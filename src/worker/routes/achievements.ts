import { Hono, type Context } from 'hono'
import type { FreebuffUser } from '@freebuff/auth'

import { isAdminUser } from '../admin'
import { notifyAllAdmins } from '../notifications-helper'
import { currentUser } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import {
  notifyAchievementApproved,
  notifyAchievementComment,
  notifyAchievementCongratulated,
  notifyAchievementFeatured,
  notifyAchievementMilestone,
} from '../notify'

export const achievements = new Hono<AppContext>()

/**
 * A notification must never delay or fail the action it describes: the write is
 * already saved, so an email problem is not the member's problem.
 */
function notifyLater(c: { executionCtx: { waitUntil(promise: Promise<unknown>): void } }, work: Promise<unknown>) {
  try {
    c.executionCtx.waitUntil(work.catch((error) => console.error('[achievements] notification failed', error)))
  } catch (error) {
    console.error('[achievements] could not schedule a notification', error)
  }
}

/**
 * Reads a page of achievements. This is the public wall, readable without a
 * session, so the viewer is resolved from the request rather than assumed.
 * Only an admin may ask for a non-published status; everyone else is pinned to
 * the published wall whatever ?status they pass.
 */
export async function listAchievements(c: Context<AppContext>) {
  const db = c.get('db')
  const viewer = await achievementViewer(c)
  const requestedStatus = c.req.query('status') ?? 'published'
  const statuses = ['published', 'pending', 'rejected', 'draft']
  const status = isAdminUser(c.env, viewer) && statuses.includes(requestedStatus) ? requestedStatus : 'published'
  const viewerSub = viewer?.sub ?? null
  const category = c.req.query('category') ?? ''
  const author = c.req.query('author') ?? ''
  const featured = c.req.query('featured') === 'true'
  const search = c.req.query('search') ?? ''
  const page = Math.max(1, Number(c.req.query('page') ?? '1') || 1)
  const limit = Math.min(50, Math.max(1, Number(c.req.query('limit') ?? '12') || 12))
  const offset = (page - 1) * limit

  const filters: string[] = ['a.status = ?']
  const binds: unknown[] = [status]
  if (category) {
    filters.push('a.category = ?')
    binds.push(category)
  }
  if (author) {
    filters.push('a.author_sub = ?')
    binds.push(author)
  }
  if (featured) filters.push('a.featured = 1')
  if (search) {
    filters.push('(LOWER(a.title) LIKE ? OR LOWER(a.description) LIKE ? OR LOWER(h.name) LIKE ?)')
    const needle = `%${search.toLowerCase()}%`
    binds.push(needle, needle, needle)
  }
  const where = filters.join(' AND ')

  const [rows, count] = await db.batch([
    db
      .prepare(
        `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture
         FROM achievements a JOIN hikers h ON a.author_sub = h.sub
         WHERE ${where}
         ORDER BY a.featured DESC, a.created_at DESC
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, limit, offset),
    db
      .prepare(`SELECT COUNT(*) AS c FROM achievements a JOIN hikers h ON a.author_sub = h.sub WHERE ${where}`)
      .bind(...binds),
  ])

  const list = rows.results as Record<string, unknown>[]
  const ids = list.map((row) => row.id as string)
  const mediaByAchievement = new Map<string, Record<string, unknown>[]>()
  const reactionsByAchievement = new Map<string, Record<string, number>>()
  const commentsByAchievement = new Map<string, number>()
  const bookmarkedIds = new Set<string>()
  const mineByAchievement = new Map<string, string | null>()
  if (ids.length > 0) {
    const placeholders = ids.map(() => '?').join(', ')
    const [mediaRows, reactionRows, commentRows, bookmarkRows, mineRows] = await db.batch([
      db.prepare(`SELECT * FROM achievement_media WHERE achievement_id IN (${placeholders}) ORDER BY sort_order ASC`).bind(...ids),
      db
        .prepare(`SELECT achievement_id, reaction, COUNT(*) AS count FROM achievement_reactions WHERE achievement_id IN (${placeholders}) GROUP BY achievement_id, reaction`)
        .bind(...ids),
      db
        .prepare(`SELECT achievement_id, COUNT(*) AS count FROM achievement_comments WHERE achievement_id IN (${placeholders}) GROUP BY achievement_id`)
        .bind(...ids),
      db
        .prepare(`SELECT achievement_id FROM achievement_bookmarks WHERE achievement_id IN (${placeholders}) AND hiker_sub = ?`)
        .bind(...ids, viewerSub ?? ''),
      db
        .prepare(`SELECT achievement_id, reaction FROM achievement_reactions WHERE achievement_id IN (${placeholders}) AND hiker_sub = ?`)
        .bind(...ids, viewerSub ?? ''),
    ])
    for (const row of (mediaRows.results ?? []) as Record<string, unknown>[]) {
      const key = row.achievement_id as string
      const bucket = mediaByAchievement.get(key) ?? []
      bucket.push(row)
      mediaByAchievement.set(key, bucket)
    }
    for (const row of (reactionRows.results ?? []) as Record<string, unknown>[]) {
      const key = row.achievement_id as string
      const bucket = reactionsByAchievement.get(key) ?? {}
      bucket[row.reaction as string] = Number(row.count)
      reactionsByAchievement.set(key, bucket)
    }
    for (const row of (commentRows.results ?? []) as Record<string, unknown>[]) {
      commentsByAchievement.set(row.achievement_id as string, Number(row.count))
    }
    for (const row of (bookmarkRows.results ?? []) as Record<string, unknown>[]) {
      bookmarkedIds.add(row.achievement_id as string)
    }
    for (const row of (mineRows.results ?? []) as Record<string, unknown>[]) {
      mineByAchievement.set(row.achievement_id as string, (row.reaction as string) ?? null)
    }
  }

  const total = Number((count as { results?: { c: number }[] }).results?.[0]?.c ?? 0)
  return c.json({
    achievements: list.map((r) => ({
      ...mapAchievementRow(r, mediaByAchievement.get(r.id as string) ?? []),
      reactions: reactionsByAchievement.get(r.id as string) ?? {},
      commentCount: commentsByAchievement.get(r.id as string) ?? 0,
      bookmarked: bookmarkedIds.has(r.id as string),
      mine: viewerSub ? (mineByAchievement.get(r.id as string) ?? null) : null,
    })),
    total,
    page,
    limit,
    hasMore: offset + list.length < total,
  })
}

/** A single published achievement, reachable by its permanent URL. */
export async function getAchievement(c: Context<AppContext>) {
  const db = c.get('db')
  const achievementId = c.req.param('id') as string
  const viewer = await achievementViewer(c)
  const viewerSub = viewer?.sub ?? null
  const row = await db
    .prepare(
      `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture
       FROM achievements a JOIN hikers h ON a.author_sub = h.sub WHERE a.id = ?`,
    )
    .bind(achievementId)
    .first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  // A pending, rejected or draft record is not public, even by permalink: only
  // an admin may open one, and anyone else sees the same 404 as a missing id.
  if (row.status !== 'published' && !isAdminUser(c.env, viewer)) {
    return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  }
  const [media, comments, bookmarked, mine] = await db.batch([
    db.prepare(`SELECT * FROM achievement_media WHERE achievement_id = ? ORDER BY sort_order ASC`).bind(achievementId),
    db
      .prepare(
        `SELECT c.id, c.body, c.parent_id, c.created_at, c.author_sub, h.name AS author_name, h.avatar_key, h.picture, h.hue
         FROM achievement_comments c JOIN hikers h ON h.sub = c.author_sub
         WHERE c.achievement_id = ? ORDER BY c.created_at ASC`,
      )
      .bind(achievementId),
    db
      .prepare(`SELECT 1 AS ok FROM achievement_bookmarks WHERE achievement_id = ? AND hiker_sub = ?`)
      .bind(achievementId, viewerSub ?? ''),
    db
      .prepare(`SELECT reaction FROM achievement_reactions WHERE achievement_id = ? AND hiker_sub = ?`)
      .bind(achievementId, viewerSub ?? ''),
  ])
  const detail = mapAchievementRow(row, (media.results ?? []) as Record<string, unknown>[], true)
  return c.json({
    achievement: {
      ...detail,
      reactions: await reactionSummary(db, achievementId),
      comments: ((comments.results ?? []) as Record<string, unknown>[]).map(mapComment),
      commentCount: Number((comments.results ?? []).length),
      bookmarked: viewerSub ? Boolean(bookmarked.results?.length) : false,
      mine: viewerSub ? (((mine.results?.[0] as { reaction?: string } | undefined)?.reaction) ?? null) : null,
    },
  })
}

/** Creates an achievement. Any signed-in member may submit; it enters the queue. */
achievements.post('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json()) as Record<string, unknown>
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) return c.json({ error: 'bad_request', message: 'Give your achievement a title.' }, 400)
  if (title.length > 160) return c.json({ error: 'bad_request', message: 'Keep the title under 160 characters.' }, 400)
  const category = typeof body.category === 'string' && body.category ? body.category : 'hiking'
  const sourceUrl = typeof body.sourceUrl === 'string' && body.sourceUrl.trim() ? body.sourceUrl.trim() : null
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
    return c.json({ error: 'bad_request', message: 'The source link must start with http:// or https://.' }, 400)
  }
  // Prevent duplicate submissions of the same link by the same member.
  if (sourceUrl) {
    const duplicate = await db
      .prepare(`SELECT id FROM achievements WHERE author_sub = ? AND source_url = ? AND status <> 'rejected'`)
      .bind(user.sub, sourceUrl)
      .first<{ id: string }>()
    if (duplicate) return c.json({ error: 'duplicate', message: 'You have already shared this link.' }, 409)
  }

  const achievementId = id()
  const at = now()
  await db
    .prepare(
      `INSERT INTO achievements
        (id, author_sub, title, category, description, achieved_on, location, country,
         source_url, source_platform, distance_km, elevation_m, duration_min, extra_stats,
         preview_title, preview_image, preview_site, status, featured, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    )
    .bind(
      achievementId,
      user.sub,
      title,
      category,
      textOrNull(body.description, 4000),
      textOrNull(body.achievedOn, 10),
      textOrNull(body.location, 160),
      textOrNull(body.country, 80),
      sourceUrl,
      textOrNull(body.sourcePlatform, 80),
      numberOrNull(body.distanceKm),
      integerOrNull(body.elevationM),
      integerOrNull(body.durationMin),
      textOrNull(body.extraStats, 1000),
      textOrNull(body.previewTitle, 200),
      textOrNull(body.previewImage, 2000),
      textOrNull(body.previewSite, 80),
      typeof body.status === 'string' && body.status === 'draft' ? 'draft' : 'pending',
      at,
      at,
    )
    .run()

  const media = Array.isArray(body.media) ? body.media : []
  for (let i = 0; i < media.length && i < 12; i++) {
    const item = media[i] as Record<string, unknown>
    await db
      .prepare(
        `INSERT INTO achievement_media (id, achievement_id, object_key, src_url, media_type, caption, sort_order, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id(),
        achievementId,
        textOrNull(item.objectKey, 400),
        textOrNull(item.srcUrl, 2000),
        item.mediaType === 'video' ? 'video' : 'image',
        textOrNull(item.caption, 300),
        i,
        at,
      )
      .run()
  }

  // Notify admins about the new pending achievement (best-effort, non-blocking).
  if (typeof body.status !== 'string' || body.status !== 'draft') {
    try {
      await notifyAllAdmins(db, c.env, {
        type: 'pending_achievement',
        title: `New achievement: ${title}`,
        body: `${user.name ?? user.email ?? 'A member'} submitted "${title}" for approval.`,
        link: `/achievements/${achievementId}`,
      })
    } catch {
      // Best effort.
    }
  }

  return c.json({ achievement: await loadAchievement(db, achievementId), status: 'pending' }, 201)
})

/** Admin: approves (publishes) and optionally features an achievement. */
achievements.patch('/:id/approve', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const row = await db
    .prepare(`SELECT author_sub, status, featured FROM achievements WHERE id = ?`)
    .bind(achievementId)
    .first<{ author_sub: string; status: string | null; featured: number | null }>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  const admin = isAdminUser(c.env, user)
  if (!admin) {
    return c.json({ error: 'forbidden', message: 'Only admins can approve achievements.' }, 403)
  }

  const body = (await c.req.json()) as Record<string, unknown>
  const approved = body.approved === true
  const featured = body.featured === true

  const sets: string[] = []
  const binds: unknown[] = []
  const push = (sql: string, value: unknown) => {
    sets.push(sql)
    binds.push(value)
  }
  if (approved) {
    push('status = ?', 'published')
  }
  if ('featured' in body) {
    push('featured = ?', featured ? 1 : 0)
  }
  if (sets.length === 0) return c.json({ error: 'bad_request', message: 'Nothing to update.' }, 400)
  push('updated_at = ?', now())
  binds.push(achievementId)
  await db.prepare(`UPDATE achievements SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run()

  const nextStatus = approved ? 'published' : (row.status ?? 'pending')
  const nextFeatured = 'featured' in body ? featured : Number(row.featured) === 1
  if (nextStatus === 'published' && row.status !== 'published') {
    notifyLater(c, notifyAchievementApproved(c.env, db, { achievementId }))
    notifyLater(c, notifyAchievementMilestone(c.env, db, { achievementId }))
  }
  if (nextFeatured && Number(row.featured) !== 1) {
    notifyLater(c, notifyAchievementFeatured(c.env, db, { achievementId }))
  }
  return c.json({ ok: true })
})

/** Admin: features or unfeatures an achievement. */
achievements.patch('/:id/feature', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const row = await db
    .prepare(`SELECT author_sub, status, featured FROM achievements WHERE id = ?`)
    .bind(achievementId)
    .first<{ author_sub: string; status: string | null; featured: number | null }>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  const admin = isAdminUser(c.env, user)
  if (!admin) {
    return c.json({ error: 'forbidden', message: 'Only admins can feature achievements.' }, 403)
  }

  const body = (await c.req.json()) as Record<string, unknown>
  const featured = body.featured === true
  await db.prepare(`UPDATE achievements SET featured = ?, updated_at = ? WHERE id = ?`).bind(featured ? 1 : 0, now(), achievementId).run()
  if (featured && Number(row.featured) !== 1) {
    notifyLater(c, notifyAchievementFeatured(c.env, db, { achievementId }))
  }
  return c.json({ ok: true })
})

/** Edits an achievement. The author may edit; admins may edit and moderate. */
achievements.patch('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const row = await db
    .prepare(`SELECT author_sub, status, featured FROM achievements WHERE id = ?`)
    .bind(achievementId)
    .first<{ author_sub: string; status: string | null; featured: number | null }>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  const admin = isAdminUser(c.env, user)
  if (!admin && row.author_sub !== user.sub) {
    return c.json({ error: 'forbidden', message: 'You can only edit your own achievements.' }, 403)
  }

  const body = (await c.req.json()) as Record<string, unknown>
  const sets: string[] = []
  const binds: unknown[] = []
  const push = (sql: string, value: unknown) => {
    sets.push(sql)
    binds.push(value)
  }
  if ('title' in body) push('title = ?', textOrNull(body.title, 160) ?? '')
  if ('category' in body) push('category = ?', textOrNull(body.category, 40) ?? 'hiking')
  if ('description' in body) push('description = ?', textOrNull(body.description, 4000))
  if ('achievedOn' in body) push('achieved_on = ?', textOrNull(body.achievedOn, 10))
  if ('location' in body) push('location = ?', textOrNull(body.location, 160))
  if ('country' in body) push('country = ?', textOrNull(body.country, 80))
  if ('sourceUrl' in body) {
    const url = textOrNull(body.sourceUrl, 2000)
    if (url && !/^https?:\/\//i.test(url)) return c.json({ error: 'bad_request', message: 'The source link must start with http:// or https://.' }, 400)
    push('source_url = ?', url)
  }
  if ('distanceKm' in body) push('distance_km = ?', numberOrNull(body.distanceKm))
  if ('elevationM' in body) push('elevation_m = ?', integerOrNull(body.elevationM))
  if ('durationMin' in body) push('duration_min = ?', integerOrNull(body.durationMin))
  if ('extraStats' in body) push('extra_stats = ?', textOrNull(body.extraStats, 1000))
  let nextStatus = row.status
  let nextFeatured = Number(row.featured) === 1
  if (admin && 'status' in body) {
    const status = typeof body.status === 'string' ? body.status : ''
    if (['pending', 'published', 'rejected'].includes(status)) {
      push('status = ?', status)
      nextStatus = status
    }
  }
  if (admin && 'featured' in body) {
    const featured = body.featured === true
    push('featured = ?', featured ? 1 : 0)
    nextFeatured = featured
  }
  if (sets.length === 0) return c.json({ error: 'bad_request', message: 'Nothing to update.' }, 400)
  push('updated_at = ?', now())
  binds.push(achievementId)
  await db.prepare(`UPDATE achievements SET ${sets.join(', ')} WHERE id = ?`).bind(...binds).run()
  // Tell the member about the things that happened to their achievement, but
  // only when the state actually changed — an edit that re-sends the same value
  // must not replay a notification.
  if (nextStatus === 'published' && row.status !== 'published') {
    notifyLater(c, notifyAchievementApproved(c.env, db, { achievementId }))
    notifyLater(c, notifyAchievementMilestone(c.env, db, { achievementId }))
  }
  if (nextFeatured && Number(row.featured) !== 1) {
    notifyLater(c, notifyAchievementFeatured(c.env, db, { achievementId }))
  }
  return c.json({ achievement: await loadAchievement(db, achievementId) })
})

/** Deletes an achievement and everything that hangs off it. */
achievements.delete('/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const row = await db.prepare(`SELECT author_sub FROM achievements WHERE id = ?`).bind(achievementId).first<{ author_sub: string }>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  if (!isAdminUser(c.env, user) && row.author_sub !== user.sub) {
    return c.json({ error: 'forbidden', message: 'You can only delete your own achievements.' }, 403)
  }
  await removeAchievement(db, c.env, achievementId)
  return c.json({ ok: true })
})

/**
 * Upload a photo for an achievement.
 * Body: multipart/form-data with 'file' field and 'achievementId' field.
 * Returns { url: string } that can be used as src_url in achievement_media.
 */
achievements.post('/photo', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'signin_required' }, 401)

  const bucket = c.env.FILES
  if (!bucket) return c.json({ error: 'storage_missing', message: 'Photo uploads need R2 storage named FILES.' }, 503)

  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File) || file.size < 1) return c.json({ error: 'Choose a photo to upload.' }, 400)
  if (!file.type.startsWith('image/')) return c.json({ error: 'Please upload an image file.' }, 400)
  if (file.size > 12 * 1024 * 1024) return c.json({ error: 'Photo is too large (max 12 MB).' }, 400)

  const achievementId = form.get('achievementId')
  if (typeof achievementId !== 'string' || !achievementId) {
    return c.json({ error: 'achievement_id_required', message: 'Achievement ID is required.' }, 400)
  }

  const achievement = await db
    .prepare(`SELECT a.*, h.name AS author_name FROM achievements a JOIN hikers h ON a.author_sub = h.sub WHERE a.id = ?`)
    .bind(achievementId)
    .first<{ id: string; author_sub: string }>()
  if (!achievement) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  if (achievement.author_sub !== user.sub && !isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the achievement owner or admin may upload photos.' }, 403)
  }

  const photoId = id()
  const key = `achievements/${achievementId}/${photoId}`
  await bucket.put(key, file.stream(), { httpMetadata: { contentType: file.type } })
  const t = now()
  await db
    .prepare(`INSERT INTO achievement_media (id, achievement_id, object_key, src_url, media_type, caption, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(photoId, achievementId, key, `/api/gallery/file/${photoId}`, 'image', null, 0, t)
    .run()
  return c.json({ url: `/api/gallery/file/${photoId}` })
})

/**
 * Link preview for the share dialog. Reads only what a public page already
 * publishes: Open Graph, oEmbed and the page title. It never bypasses a login,
 * never runs scripts and never follows a non-public address.
 */
achievements.post('/preview', async (c) => {
  const body = (await c.req.json()) as { url?: string }
  const url = typeof body.url === 'string' ? body.url.trim() : ''
  if (!/^https?:\/\//i.test(url)) {
    return c.json({ error: 'bad_request', message: 'Paste a link that starts with http:// or https://.' }, 400)
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return c.json({ error: 'bad_request', message: 'That does not look like a web address.' }, 400)
  }
  if (isPrivateHost(parsed.hostname)) {
    return c.json({ error: 'bad_request', message: 'That address is not publicly reachable.' }, 400)
  }
  try {
    const response = await fetch(parsed.toString(), {
      headers: { 'User-Agent': 'AdventurNextBot/1.0 (+https://adventurnext.freebuff.site)', Accept: 'text/html' },
      redirect: 'follow',
    })
    if (!response.ok) {
      return c.json({ preview: { url, ok: false, site: siteFromHost(parsed.hostname) } })
    }
    const type = response.headers.get('content-type') ?? ''
    if (!type.includes('text/html')) {
      return c.json({ preview: { url, ok: false, site: siteFromHost(parsed.hostname) } })
    }
    const html = (await response.text()).slice(0, 500_000)
    return c.json({ preview: { url, ok: true, site: siteFromHost(parsed.hostname), ...readOpenGraph(html) } })
  } catch {
    return c.json({ preview: { url, ok: false, site: siteFromHost(parsed.hostname) } })
  }
})

/** Sets, changes or clears the signed-in member's reaction. */
achievements.put('/:id/reaction', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const body = (await c.req.json()) as { reaction?: string }
  const allowed = ['like', 'congratulations', 'amazing', 'inspirational', 'respect', 'keep_going']
  const reaction = typeof body.reaction === 'string' && allowed.includes(body.reaction) ? body.reaction : null
  const previous = await db
    .prepare(`SELECT reaction FROM achievement_reactions WHERE achievement_id = ? AND hiker_sub = ?`)
    .bind(achievementId, user.sub)
    .first<{ reaction: string }>()
  await db.prepare(`DELETE FROM achievement_reactions WHERE achievement_id = ? AND hiker_sub = ?`).bind(achievementId, user.sub).run()
  if (reaction) {
    await db
      .prepare(`INSERT INTO achievement_reactions (achievement_id, hiker_sub, reaction, created_at) VALUES (?, ?, ?, ?)`)
      .bind(achievementId, user.sub, reaction, now())
      .run()
  }
  // The author hears about a new congratulations on their achievement, not about
  // every reaction or about a cleared one.
  if (reaction === 'congratulations' && previous?.reaction !== 'congratulations') {
    notifyLater(c, notifyAchievementCongratulated(c.env, db, { achievementId, actorSub: user.sub }))
  }
  return c.json({ reactions: await reactionSummary(db, achievementId), mine: reaction })
})

/** Adds a comment, or a reply when a parent is supplied. */
achievements.post('/:id/comments', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const body = (await c.req.json()) as { body?: string; parentId?: string }
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text) return c.json({ error: 'bad_request', message: 'Write a comment first.' }, 400)
  if (text.length > 2000) return c.json({ error: 'bad_request', message: 'Keep comments under 2,000 characters.' }, 400)
  const exists = await db.prepare(`SELECT id FROM achievements WHERE id = ?`).bind(achievementId).first<{ id: string }>()
  if (!exists) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  const parentId = typeof body.parentId === 'string' && body.parentId ? body.parentId : null
  const commentId = id()
  const at = now()
  await db
    .prepare(`INSERT INTO achievement_comments (id, achievement_id, author_sub, parent_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(commentId, achievementId, user.sub, parentId, text, at, at)
    .run()
  // The author hears about a comment, and a reply notifies the person whose
  // comment was answered instead of the achievement author.
  notifyLater(c, notifyAchievementComment(c.env, db, { achievementId, actorSub: user.sub, comment: text, parentId }))
  const comment = await db
    .prepare(
      `SELECT c.id, c.body, c.parent_id, c.created_at, c.author_sub, h.name AS author_name, h.avatar_key, h.picture, h.hue
       FROM achievement_comments c JOIN hikers h ON h.sub = c.author_sub WHERE c.id = ?`,
    )
    .bind(commentId)
    .first<Record<string, unknown>>()
  return c.json({ comment: mapComment(comment!), commentCount: await commentCount(db, achievementId) }, 201)
})

/** Edits or deletes a comment. Authors own their words; admins can moderate. */
achievements.patch('/:id/comments/:commentId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json()) as { body?: string; delete?: boolean }
  const commentId = c.req.param('commentId')
  const row = await db
    .prepare(`SELECT author_sub, achievement_id FROM achievement_comments WHERE id = ?`)
    .bind(commentId)
    .first<{ author_sub: string; achievement_id: string }>()
  if (!row) return c.json({ error: 'not_found', message: 'Comment not found.' }, 404)
  if (!isAdminUser(c.env, user) && row.author_sub !== user.sub) {
    return c.json({ error: 'forbidden', message: 'You can only edit your own comments.' }, 403)
  }
  if (body.delete) {
    await db.prepare(`DELETE FROM achievement_comments WHERE id = ?`).bind(commentId).run()
    return c.json({ ok: true, commentCount: await commentCount(db, row.achievement_id) })
  }
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text) return c.json({ error: 'bad_request', message: 'Write a comment first.' }, 400)
  await db.prepare(`UPDATE achievement_comments SET body = ?, updated_at = ? WHERE id = ?`).bind(text.slice(0, 2000), now(), commentId).run()
  return c.json({ ok: true })
})

/** Toggles a bookmark for the signed-in member. */
achievements.put('/:id/bookmark', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const existing = await db
    .prepare(`SELECT 1 AS ok FROM achievement_bookmarks WHERE achievement_id = ? AND hiker_sub = ?`)
    .bind(achievementId, user.sub)
    .first<{ ok: number }>()
  if (existing) {
    await db.prepare(`DELETE FROM achievement_bookmarks WHERE achievement_id = ? AND hiker_sub = ?`).bind(achievementId, user.sub).run()
    return c.json({ bookmarked: false })
  }
  await db
    .prepare(`INSERT INTO achievement_bookmarks (achievement_id, hiker_sub, created_at) VALUES (?, ?, ?)`)
    .bind(achievementId, user.sub, now())
    .run()
  return c.json({ bookmarked: true })
})

/** The signed-in member's bookmarked achievements. */
achievements.get('/mine/bookmarks', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const rows = await db
    .prepare(
      `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture, b.created_at AS bookmarked_at
       FROM achievement_bookmarks b
       JOIN achievements a ON a.id = b.achievement_id
       JOIN hikers h ON h.sub = a.author_sub
       WHERE b.hiker_sub = ?
       ORDER BY b.created_at DESC`,
    )
    .bind(user.sub)
    .all<Record<string, unknown>>()
  return c.json({ achievements: (rows.results ?? []).map((row) => mapAchievementRow(row, [])) })
})

/** The achievements shared by one member, for their profile page. */
achievements.get('/member/:sub', async (c) => {
  const db = c.get('db')
  const sub = c.req.param('sub')
  const viewer = c.get('user')
  const includeHidden = isAdminUser(c.env, viewer) || viewer.sub === sub
  const statuses = includeHidden ? ['published', 'pending', 'rejected'] : ['published']
  const placeholders = statuses.map(() => '?').join(', ')
  const rows = await db
    .prepare(
      `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture
       FROM achievements a JOIN hikers h ON a.author_sub = h.sub
       WHERE a.author_sub = ? AND a.status IN (${placeholders})
       ORDER BY a.created_at DESC`,
    )
    .bind(sub, ...statuses)
    .all<Record<string, unknown>>()
  const list = rows.results ?? []
  const totalDistance = list.reduce((sum, row) => sum + Number(row.distance_km ?? 0), 0)
  return c.json({
    achievements: list.map((row) => mapAchievementRow(row, [])),
    summary: {
      total: list.length,
      distanceKm: Math.round(totalDistance * 10) / 10,
      categories: list.reduce<Record<string, number>>((acc, row) => {
        const key = String(row.category ?? 'hiking')
        acc[key] = (acc[key] ?? 0) + 1
        return acc
      }, {}),
    },
  })
})

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * The viewer of a public read. The wall and a permalink are readable without a
 * session, so `c.get('user')` may never have been set; resolve the request's own
 * session when the authenticated middleware did not run.
 */
async function achievementViewer(c: Context<AppContext>): Promise<FreebuffUser | null> {
  const setUser = c.get('user') as FreebuffUser | undefined
  if (setUser) return setUser
  return currentUser(c.env, c.req.raw)
}

function textOrNull(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : null
}

function numberOrNull(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : null
}

function integerOrNull(value: unknown): number | null {
  const parsed = numberOrNull(value)
  return parsed === null ? null : Math.round(parsed)
}

export function mapAchievementRow(row: Record<string, unknown>, media: Record<string, unknown>[], detail = false) {
  return {
    id: row.id,
    authorSub: row.author_sub,
    title: row.title,
    category: row.category,
    description: row.description,
    achievedOn: row.achieved_on,
    location: row.location,
    country: row.country,
    sourceUrl: row.source_url,
    sourcePlatform: row.source_platform,
    distanceKm: row.distance_km === null || row.distance_km === undefined ? null : Number(row.distance_km),
    elevationM: row.elevation_m === null || row.elevation_m === undefined ? null : Number(row.elevation_m),
    durationMin: row.duration_min === null || row.duration_min === undefined ? null : Number(row.duration_min),
    extraStats: row.extra_stats,
    previewTitle: row.preview_title,
    previewImage: row.preview_image,
    previewSite: row.preview_site,
    status: row.status,
    featured: Number(row.featured) === 1,
    createdAt: Number(row.created_at),
    bookmarkedAt: row.bookmarked_at ? Number(row.bookmarked_at) : null,
    author: {
      sub: row.author_sub,
      name: (row.author_name as string | null) ?? 'A hiker',
      avatarKey: (row.author_avatar as string | null) ?? null,
      picture: (row.author_picture as string | null) ?? null,
    },
    media: media.map((item) => ({
      id: item.id,
      src: item.object_key ? `/api/gallery/file/${encodeURIComponent(item.id as string)}` : item.src_url,
      srcUrl: item.src_url ?? null,
      mediaType: (item.media_type as string) ?? 'image',
      caption: item.caption ?? null,
      sortOrder: Number(item.sort_order ?? 0),
    })),
    ...(detail ? {} : {}),
  }
}

async function loadAchievement(db: D1Database, achievementId: string) {
  const row = await db
    .prepare(
      `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture
       FROM achievements a JOIN hikers h ON a.author_sub = h.sub WHERE a.id = ?`,
    )
    .bind(achievementId)
    .first<Record<string, unknown>>()
  if (!row) return null
  const media = await db
    .prepare(`SELECT * FROM achievement_media WHERE achievement_id = ? ORDER BY sort_order ASC`)
    .bind(achievementId)
    .all<Record<string, unknown>>()
  return mapAchievementRow(row, media.results ?? [])
}

async function reactionSummary(db: D1Database, achievementId: string) {
  const rows = await db
    .prepare(`SELECT reaction, COUNT(*) AS count FROM achievement_reactions WHERE achievement_id = ? GROUP BY reaction`)
    .bind(achievementId)
    .all<{ reaction: string; count: number }>()
  const counts: Record<string, number> = {}
  for (const row of rows.results ?? []) counts[row.reaction] = Number(row.count)
  return counts
}

async function commentCount(db: D1Database, achievementId: string) {
  const row = await db.prepare(`SELECT COUNT(*) AS c FROM achievement_comments WHERE achievement_id = ?`).bind(achievementId).first<{ c: number }>()
  return Number(row?.c ?? 0)
}

function mapComment(row: Record<string, unknown>) {
  return {
    id: row.id,
    body: row.body,
    parentId: row.parent_id ?? null,
    createdAt: Number(row.created_at),
    author: {
      sub: row.author_sub,
      name: (row.author_name as string | null) ?? 'A hiker',
      avatarKey: (row.avatar_key as string | null) ?? null,
      picture: (row.picture as string | null) ?? null,
      hue: Number(row.hue ?? 140),
    },
  }
}

async function removeAchievement(db: D1Database, env: AppContext['Bindings'], achievementId: string) {
  const media = await db.prepare(`SELECT object_key FROM achievement_media WHERE achievement_id = ?`).bind(achievementId).all<{ object_key: string | null }>()
  const bucket = env?.FILES
  for (const row of media.results ?? []) {
    if (bucket && row.object_key) await bucket.delete(row.object_key).catch(() => undefined)
  }
  await db.batch([
    db.prepare(`DELETE FROM achievement_media WHERE achievement_id = ?`).bind(achievementId),
    db.prepare(`DELETE FROM achievement_reactions WHERE achievement_id = ?`).bind(achievementId),
    db.prepare(`DELETE FROM achievement_comments WHERE achievement_id = ?`).bind(achievementId),
    db.prepare(`DELETE FROM achievement_bookmarks WHERE achievement_id = ?`).bind(achievementId),
    db.prepare(`DELETE FROM achievements WHERE id = ?`).bind(achievementId),
  ])
}

const PLATFORM_NAMES: Record<string, string> = {
  'wikiloc.com': 'Wikiloc',
  'strava.com': 'Strava',
  'garmin.com': 'Garmin Connect',
  'connect.garmin.com': 'Garmin Connect',
  'komoot.com': 'Komoot',
  'alltrails.com': 'AllTrails',
  'relive.cc': 'Relive',
  'runkeeper.com': 'Runkeeper',
  'adidas.com': 'Adidas Running',
  'utmb.world': 'UTMB',
  'instagram.com': 'Instagram',
  'facebook.com': 'Facebook',
  'youtube.com': 'YouTube',
}

function siteFromHost(hostname: string): string {
  const host = hostname.replace(/^www\./, '')
  for (const [domain, name] of Object.entries(PLATFORM_NAMES)) {
    if (host === domain || host.endsWith(`.${domain}`)) return name
  }
  return host
}

function isPrivateHost(hostname: string): boolean {
  const host = hostname.toLowerCase()
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true
  if (!host.includes('.')) return true
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':')) {
    if (host === '127.0.0.1' || host.startsWith('10.') || host.startsWith('192.168.') || host.startsWith('169.254.')) return true
    const parts = host.split('.').map(Number)
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
    return false
  }
  return false
}

function readOpenGraph(html: string) {
  const meta = (property: string) => {
    const patterns = [
      new RegExp(`<meta[^>]+property=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'),
      new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${property}["']`, 'i'),
      new RegExp(`<meta[^>]+name=["']${property}["'][^>]+content=["']([^"']*)["']`, 'i'),
    ]
    for (const pattern of patterns) {
      const match = pattern.exec(html)
      if (match?.[1]) return decodeHtml(match[1].trim())
    }
    return ''
  }
  const titleTag = /<title[^>]*>([^<]*)<\/title>/i.exec(html)
  return {
    title: meta('og:title') || meta('twitter:title') || decodeHtml(titleTag?.[1]?.trim() ?? ''),
    description: meta('og:description') || meta('twitter:description') || meta('description'),
    image: meta('og:image') || meta('twitter:image'),
  }
}

function decodeHtml(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#x27;/g, "'")
}