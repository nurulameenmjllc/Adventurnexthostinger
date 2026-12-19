import { Hono, type Context } from 'hono'
import type { FreebuffUser } from '@freebuff/auth'

import { isAdminUser } from '../admin'
import { upsertRequestNotification } from '../notifications-helper'
import { recordAudit } from '../audit'
import {
  REPORT_REASONS,
  isDuplicateComment,
  isDuplicatePost,
  notifyStory,
  recordMentions,
  recordModeration,
  storyBlocked,
  storyHiker,
  storyIsMinor,
  storyPostingRestricted,
  storyPrefs,
} from '../stories'
import { currentUser } from '../auth'
import { STORY_CATEGORIES } from '../../shared/stories'
import { id, likeContains, now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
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

/** The ADVENTURE STORIES categories, plus the legacy keys the wall already used. */
export const STORY_CATEGORY_KEYS = STORY_CATEGORIES.map((c) => c.key)
const LEGACY_CATEGORY_KEYS = ['hiking', 'running', 'cycling', 'mountaineering', 'fitness', 'special']
export const ACCEPTED_CATEGORY_KEYS: string[] = [...STORY_CATEGORY_KEYS, ...LEGACY_CATEGORY_KEYS]

/** The legacy 'hiking' key is shown under Hiking Memories. */
function categoryFilterValues(category: string): string[] {
  if (category === 'hiking_memories') return ['hiking_memories', 'hiking']
  return [category]
}

const IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']

/** Guard shared by every write: the member exists, is approved and is not restricted. */
async function storyWriteGuard(
  db: D1Database,
  sub: string,
  kind: 'post' | 'comment' | 'react',
): Promise<Response | null> {
  const hiker = await storyHiker(db, sub)
  if (!hiker) return new Response(JSON.stringify({ error: 'not_found', message: 'Member not found.' }), { status: 404, headers: { 'content-type': 'application/json' } })
  const approval = (hiker.registration_approval_status ?? '').toLowerCase()
  const juniorBad = hiker.junior_status && ['rejected', 'consent_withdrawn', 'suspended'].includes(hiker.junior_status)
  if (approval === 'rejected' || approval === 'disabled' || approval === 'suspended' || approval === 'blocked' || juniorBad || storyBlocked(hiker)) {
    return new Response(JSON.stringify({ error: 'forbidden', message: 'This account cannot take part in Adventure Stories right now.' }), { status: 403, headers: { 'content-type': 'application/json' } })
  }
  if (kind !== 'react' && (await storyPostingRestricted(db, sub))) {
    return new Response(JSON.stringify({ error: 'restricted', message: 'Your posting privileges are temporarily restricted. Please contact an admin if you think this is wrong.' }), { status: 403, headers: { 'content-type': 'application/json' } })
  }
  return null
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

  const sort = c.req.query('sort') ?? ''
  const tripId = c.req.query('tripId') ?? ''
  // Another member's posts show here only when that member shares them.
  // The author and an admin always pass. A hidden view answers empty with a
  // zero total, and the page queries never run.
  if (author && author !== viewerSub && !isAdminUser(c.env, viewer)) {
    const prefs = await storyPrefs(db, author)
    if (!prefs.sharePostsPublicly) {
      return c.json({ achievements: [], total: 0, page, limit, hasMore: false })
    }
  }

  const filters: string[] = ['a.status = ?', 'a.hidden_at IS NULL']
  const binds: unknown[] = [status]
  if (category) {
    const values = categoryFilterValues(category)
    filters.push(`a.category IN (${values.map(() => '?').join(', ')})`)
    binds.push(...values)
  }
  if (tripId) {
    filters.push('a.trip_id = ?')
    binds.push(tripId)
  }
  if (author) {
    filters.push('a.author_sub = ?')
    binds.push(author)
  }
  if (featured) filters.push('a.featured = 1')
  if (search) {
    // Escape LIKE wildcards: without this, searching "%" or "_" matches every
    // story (a member could use it to pull the whole feed through search).
    filters.push("(LOWER(a.title) LIKE ? ESCAPE '\\' OR LOWER(a.description) LIKE ? ESCAPE '\\' OR LOWER(h.name) LIKE ? ESCAPE '\\')")
    const needle = likeContains(search.toLowerCase())
    binds.push(needle, needle, needle)
  }
  const where = filters.join(' AND ')
  const tripJoin = `LEFT JOIN trips t ON t.id = a.trip_id LEFT JOIN trails tr ON tr.id = t.trail_id`
  const likeCount = `(SELECT COUNT(*) FROM achievement_reactions r WHERE r.achievement_id = a.id AND r.reaction = 'like')`
  const commentSubquery = `(SELECT COUNT(*) FROM achievement_comments c WHERE c.achievement_id = a.id AND c.hidden_at IS NULL)`
  const orderBy =
    sort === 'liked'
      ? `${likeCount} DESC, a.created_at DESC`
      : sort === 'discussed'
        ? `${commentSubquery} DESC, a.created_at DESC`
        : 'a.featured DESC, a.created_at DESC'

  let rows: Awaited<ReturnType<D1Database['batch']>>[number]
  let count: Awaited<ReturnType<D1Database['batch']>>[number]
  try {
  const [rowsResult, countResult] = await db.batch([
    db
      .prepare(
        `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture,
                t.title AS linked_trip_title, t.meet_at AS linked_trip_meet_at, tr.region AS linked_trip_region,
                ${likeCount} AS like_count, ${commentSubquery} AS real_comment_count
         FROM achievements a JOIN hikers h ON a.author_sub = h.sub
         ${tripJoin}
         WHERE ${where}
         ORDER BY ${orderBy}
         LIMIT ? OFFSET ?`,
      )
      .bind(...binds, limit, offset),
    db
      .prepare(`SELECT COUNT(*) AS c FROM achievements a JOIN hikers h ON a.author_sub = h.sub ${tripJoin} WHERE ${where}`)
      .bind(...binds),
  ])
  rows = rowsResult
  count = countResult
  } catch {
    return c.json({ achievements: [], total: 0, page, limit, hasMore: false })
  }

  const list = (rows.results ?? []) as Record<string, unknown>[]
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
        .prepare(`SELECT achievement_id, COUNT(*) AS count FROM achievement_comments WHERE achievement_id IN (${placeholders}) AND hidden_at IS NULL GROUP BY achievement_id`)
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
      likeCount: Number(r.like_count ?? 0),
      commentCount: commentsByAchievement.get(r.id as string) ?? Number(r.real_comment_count ?? 0),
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
      `SELECT a.*, h.name AS author_name, h.avatar_key AS author_avatar, h.picture AS author_picture,
              t.title AS linked_trip_title, t.meet_at AS linked_trip_meet_at, tr.region AS linked_trip_region
       FROM achievements a JOIN hikers h ON a.author_sub = h.sub
       LEFT JOIN trips t ON t.id = a.trip_id LEFT JOIN trails tr ON tr.id = t.trail_id WHERE a.id = ?`,
    )
    .bind(achievementId)
    .first<Record<string, unknown>>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  // A pending, rejected or draft record is not public, even by permalink: only
  // an admin may open one, and anyone else sees the same 404 as a missing id.
  // A hidden post is the same to everyone except its author and an admin.
  const viewerIsAdmin = isAdminUser(c.env, viewer)
  if (row.status !== 'published' && !viewerIsAdmin) {
    return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  }
  if (row.hidden_at != null && !viewerIsAdmin && viewerSub !== row.author_sub) {
    return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  }
  const [media, comments, bookmarked, mine] = await db.batch([
    db.prepare(`SELECT * FROM achievement_media WHERE achievement_id = ? ORDER BY sort_order ASC`).bind(achievementId),
    db
      .prepare(
        `SELECT c.id, c.body, c.parent_id, c.created_at, c.author_sub, h.name AS author_name, h.avatar_key, h.picture, h.hue,
                (SELECT COUNT(*) FROM achievement_comment_likes cl WHERE cl.comment_id = c.id) AS like_count,
                (SELECT COUNT(*) FROM achievement_comment_likes cl WHERE cl.comment_id = c.id AND cl.hiker_sub = ?) AS liked_by_me
         FROM achievement_comments c JOIN hikers h ON h.sub = c.author_sub
         WHERE c.achievement_id = ? AND (c.hidden_at IS NULL OR c.author_sub = ?)
         ORDER BY c.created_at ASC`,
      )
      .bind(viewerSub ?? '', achievementId, viewerSub ?? ''),
    db
      .prepare(`SELECT 1 AS ok FROM achievement_bookmarks WHERE achievement_id = ? AND hiker_sub = ?`)
      .bind(achievementId, viewerSub ?? ''),
    db
      .prepare(`SELECT reaction FROM achievement_reactions WHERE achievement_id = ? AND hiker_sub = ?`)
      .bind(achievementId, viewerSub ?? ''),
  ])
  const detail = mapAchievementRow(row, (media.results ?? []) as Record<string, unknown>[])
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
  const blocked = await storyWriteGuard(db, user.sub, 'post')
  if (blocked) return blocked
  const body = (await c.req.json()) as Record<string, unknown>
  const title = typeof body.title === 'string' ? body.title.trim() : ''
  if (!title) return c.json({ error: 'bad_request', message: 'Give your achievement a title.' }, 400)
  if (title.length > 160) return c.json({ error: 'bad_request', message: 'Keep the title under 160 characters.' }, 400)
  const rawCategory = typeof body.category === 'string' && body.category ? body.category : 'hiking_memories'
  const category = rawCategory === 'hiking' ? 'hiking_memories' : ACCEPTED_CATEGORY_KEYS.includes(rawCategory) ? rawCategory : 'hiking_memories'
  const description = textOrNull(body.description ?? body.body, 4000)
  if (await isDuplicatePost(db, user.sub, title, description)) {
    return c.json({ error: 'duplicate', message: 'You have just shared this story. Please wait a moment before posting it again.' }, 409)
  }
  // Junior safeguarding: an identifiable minor needs a parent/guardian
  // acknowledgement stored with the post. This flag states that the author
  // has it; moderators can hide the post when it is missing.
  const authorRow = await storyHiker(db, user.sub)
  const involvesJunior = body.involvesJunior === true || (authorRow ? storyIsMinor(authorRow) : false)
  if (involvesJunior && storyIsMinor(authorRow) && body.parentConfirmed !== true) {
    return c.json({ error: 'parent_permission_required', message: 'For a Junior Hiker story, please confirm parent/guardian permission first.' }, 400)
  }
  const tripId = typeof body.tripId === 'string' && body.tripId ? body.tripId : null
  if (tripId) {
    const trip = await db.prepare(`SELECT id FROM trips WHERE id = ?`).bind(tripId).first<{ id: string }>()
    if (!trip) return c.json({ error: 'bad_request', message: 'That hike no longer exists.' }, 400)
  }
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
         preview_title, preview_image, preview_site, status, featured, trip_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    )
    .bind(
      achievementId,
      user.sub,
      title,
      category,
      description,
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
      tripId,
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

  // Mentions in the title or story notify the members named (no contact details).
  const mentionText = `${title}
${description ?? ''}`
  try {
    await recordMentions(db, {
      achievementId,
      commentId: null,
      authorSub: user.sub,
      authorName: user.name ?? 'A member',
      postTitle: title,
      text: mentionText,
    })
  } catch {
    // Best effort: a mention must never fail the post itself.
  }

  // Notify admins about the new pending achievement through the shared request
  // notification, so it also appears in the central Requests & Notifications Centre.
  if (typeof body.status !== 'string' || body.status !== 'draft') {
    await upsertRequestNotification(db, {
      requestType: 'achievement',
      requestId: achievementId,
      type: 'pending_achievement',
      title: `New Adventure Story: ${title}`,
      body: `${user.name ?? user.email ?? 'A member'} submitted "${title}" for approval.`,
      status: 'pending',
    })
  }

  return c.json({ achievement: await loadAchievement(db, achievementId), status: 'pending' }, 201)
})

/** Admin: approves (publishes) and optionally features an achievement. */
achievements.patch('/:id/approve', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const row = await db
    .prepare(`SELECT author_sub, title, status, featured FROM achievements WHERE id = ?`)
    .bind(achievementId)
    .first<{ author_sub: string; title: string | null; status: string | null; featured: number | null }>()
  if (!row) return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  const admin = isAdminUser(c.env, user)
  if (!admin) {
    return c.json({ error: 'forbidden', message: 'Only admins can approve achievements.' }, 403)
  }

  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const approved = body.approved === true
  const featured = body.featured === true
  const rejected = body.approved === false && typeof body.reason === 'string'

  const sets: string[] = []
  const binds: unknown[] = []
  const push = (sql: string, value: unknown) => {
    sets.push(sql)
    binds.push(value)
  }
  if (approved) {
    push('status = ?', 'published')
  }
  if (rejected) {
    push('status = ?', 'rejected')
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
  if (nextStatus === 'published' && row.status !== 'published') {
    await notifyStory(db, row.author_sub, 'notifyModeration', {
      type: 'story_approved',
      title: 'Your story was approved',
      body: 'Your Adventure Story is now visible to members.',
      link: `/achievements/${achievementId}`,
    }).catch(() => undefined)
    await recordModeration(db, user, 'post.approved', 'post', achievementId, achievementId, null)
  }
  if (rejected && row.status !== 'rejected') {
    const reasonText = typeof body.reason === 'string' ? body.reason.slice(0, 500) : null
    await notifyStory(db, row.author_sub, 'notifyModeration', {
      type: 'story_rejected',
      title: 'Your story was not approved',
      body: reasonText ?? undefined,
      link: `/achievements/${achievementId}`,
    }).catch(() => undefined)
    await recordModeration(db, user, 'post.rejected', 'post', achievementId, achievementId, reasonText)
  }
  if (approved || rejected) {
    const reviewer = user.email?.trim().toLowerCase() || user.sub
    await upsertRequestNotification(db, {
      requestType: 'achievement',
      requestId: achievementId,
      type: 'pending_achievement',
      status: approved ? 'approved' : 'rejected',
      title: approved ? 'Adventure Story approved' : 'Adventure Story rejected',
      body: `"${row.title ?? 'Adventure Story'}" was ${approved ? 'approved' : 'rejected'} by ${reviewer}.`,
    })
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
  if ('category' in body) {
    const nextCategory = textOrNull(body.category, 40) ?? 'hiking_memories'
    push('category = ?', nextCategory === 'hiking' ? 'hiking_memories' : ACCEPTED_CATEGORY_KEYS.includes(nextCategory) ? nextCategory : 'hiking_memories')
  }
  if ('tripId' in body) push('trip_id = ?', textOrNull(body.tripId, 80))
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
  if (!IMAGE_MIME.includes(file.type)) return c.json({ error: 'Please upload a JPEG, PNG, WebP, GIF or AVIF image.' }, 400)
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
  const body = await readImageUpload(file)
  await bucket.put(key, body, { httpMetadata: { contentType: file.type } })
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
  const blocked = await storyWriteGuard(db, user.sub, 'react')
  if (blocked) return blocked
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
  if (reaction === 'like' && previous?.reaction !== 'like') {
    try {
      const post = await db.prepare(`SELECT author_sub, title FROM achievements WHERE id = ?`).bind(achievementId).first<{ author_sub: string; title: string }>()
      if (post && post.author_sub !== user.sub) {
        await notifyStory(db, post.author_sub, 'notifyLikes', {
          type: 'story_like',
          title: `${user.name ?? 'A member'} liked your story`,
          body: post.title,
          link: `/achievements/${achievementId}`,
        })
      }
    } catch {
      // Best effort.
    }
  }
  const likedBy = await likedByNames(db, achievementId)
  return c.json({ reactions: await reactionSummary(db, achievementId), mine: reaction, likedBy })
})

/** Adds a comment, or a reply when a parent is supplied. */
achievements.post('/:id/comments', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const blocked = await storyWriteGuard(db, user.sub, 'comment')
  if (blocked) return blocked
  const achievementId = c.req.param('id')
  const body = (await c.req.json()) as { body?: string; parentId?: string }
  const text = typeof body.body === 'string' ? body.body.trim() : ''
  if (!text) return c.json({ error: 'bad_request', message: 'Write a comment first.' }, 400)
  if (text.length > 2000) return c.json({ error: 'bad_request', message: 'Keep comments under 2,000 characters.' }, 400)
  const post = await db.prepare(`SELECT id, author_sub, title, comments_disabled, hidden_at, status FROM achievements WHERE id = ?`).bind(achievementId).first<{ id: string; author_sub: string; title: string; comments_disabled: number; hidden_at: number | null; status: string }>()
  if (!post || post.hidden_at != null || (post.status !== 'published' && !isAdminUser(c.env, user))) {
    return c.json({ error: 'not_found', message: 'Achievement not found.' }, 404)
  }
  if (Number(post.comments_disabled) === 1) {
    return c.json({ error: 'comments_disabled', message: 'Comments are turned off for this story.' }, 403)
  }
  if (await isDuplicateComment(db, user.sub, achievementId, text)) {
    return c.json({ error: 'duplicate', message: 'You have just posted that comment. Please wait a moment.' }, 409)
  }
  const parentId = typeof body.parentId === 'string' && body.parentId ? body.parentId : null
  if (parentId) {
    const parent = await db.prepare(`SELECT id FROM achievement_comments WHERE id = ? AND achievement_id = ?`).bind(parentId, achievementId).first<{ id: string }>()
    if (!parent) return c.json({ error: 'bad_request', message: 'That comment no longer exists.' }, 400)
  }
  const commentId = id()
  const at = now()
  await db
    .prepare(`INSERT INTO achievement_comments (id, achievement_id, author_sub, parent_id, body, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(commentId, achievementId, user.sub, parentId, text, at, at)
    .run()
  // The author hears about a comment, and a reply notifies the person whose
  // comment was answered instead of the achievement author.
  notifyLater(c, notifyAchievementComment(c.env, db, { achievementId, actorSub: user.sub, comment: text, parentId }))
  try {
    if (parentId) {
      const parent = await db.prepare(`SELECT author_sub FROM achievement_comments WHERE id = ?`).bind(parentId).first<{ author_sub: string }>()
      if (parent && parent.author_sub !== user.sub) {
        await notifyStory(db, parent.author_sub, 'notifyReplies', {
          type: 'story_reply',
          title: `${user.name ?? 'A member'} replied to your comment`,
          body: post.title,
          link: `/achievements/${achievementId}`,
        })
      }
    } else if (post.author_sub !== user.sub) {
      await notifyStory(db, post.author_sub, 'notifyComments', {
        type: 'story_comment',
        title: `${user.name ?? 'A member'} commented on your story`,
        body: post.title,
        link: `/achievements/${achievementId}`,
      })
    }
    await recordMentions(db, {
      achievementId,
      commentId,
      authorSub: user.sub,
      authorName: user.name ?? 'A member',
      postTitle: post.title,
      text,
    })
  } catch {
    // Best effort.
  }
  const comment = await db
    .prepare(
      `SELECT c.id, c.body, c.parent_id, c.created_at, c.author_sub, h.name AS author_name, h.avatar_key, h.picture, h.hue, 0 AS like_count, 0 AS liked_by_me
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
// ADVENTURE STORIES: comment likes, reports, moderation, preferences,
// hike albums and member search. Photo of the Month is its own page
// (routes/photo-month.ts), linked from the feed.
// ---------------------------------------------------------------------------

/** Members who liked a post, shown only when the author's privacy allows it. */
async function likedByNames(db: D1Database, achievementId: string): Promise<string[]> {
  const post = await db.prepare(`SELECT author_sub FROM achievements WHERE id = ?`).bind(achievementId).first<{ author_sub: string }>()
  if (!post) return []
  const prefs = await storyPrefs(db, post.author_sub)
  if (!prefs.showLikedBy) return []
  const rows = await db
    .prepare(
      `SELECT h.name FROM achievement_reactions r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.achievement_id = ? AND r.reaction = 'like' ORDER BY r.created_at DESC LIMIT 50`,
    )
    .bind(achievementId)
    .all<{ name: string }>()
  return (rows.results ?? []).map((r) => r.name)
}

/** Toggle a like on a comment. One active like per member, enforced by the PK. */
achievements.put('/:id/comments/:commentId/like', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const blocked = await storyWriteGuard(db, user.sub, 'react')
  if (blocked) return blocked
  const commentId = c.req.param('commentId')
  const comment = await db
    .prepare(`SELECT author_sub FROM achievement_comments WHERE id = ? AND achievement_id = ? AND hidden_at IS NULL`)
    .bind(commentId, c.req.param('id'))
    .first<{ author_sub: string }>()
  if (!comment) return c.json({ error: 'not_found', message: 'Comment not found.' }, 404)
  const existing = await db.prepare(`SELECT 1 AS ok FROM achievement_comment_likes WHERE comment_id = ? AND hiker_sub = ?`).bind(commentId, user.sub).first<{ ok: number }>()
  let liked: boolean
  if (existing) {
    await db.prepare(`DELETE FROM achievement_comment_likes WHERE comment_id = ? AND hiker_sub = ?`).bind(commentId, user.sub).run()
    liked = false
  } else {
    await db.prepare(`INSERT OR IGNORE INTO achievement_comment_likes (comment_id, hiker_sub, created_at) VALUES (?, ?, ?)`).bind(commentId, user.sub, now()).run()
    liked = true
    if (comment.author_sub !== user.sub) {
      await notifyStory(db, comment.author_sub, 'notifyLikes', {
        type: 'story_comment_like',
        title: `${user.name ?? 'A member'} liked your comment`,
        link: `/achievements/${c.req.param('id')}`,
      }).catch(() => undefined)
    }
  }
  const countRow = await db.prepare(`SELECT COUNT(*) AS c FROM achievement_comment_likes WHERE comment_id = ?`).bind(commentId).first<{ c: number }>()
  return c.json({ liked, likeCount: Number(countRow?.c ?? 0) })
})

/** Report a post, comment or photo. One open report per member per target. */
achievements.post('/:id/report', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const targetType = typeof body.targetType === 'string' ? body.targetType : 'post'
  const targetId = typeof body.targetId === 'string' && body.targetId ? body.targetId : c.req.param('id')
  const reason = typeof body.reason === 'string' ? body.reason : ''
  if (!['post', 'comment', 'photo'].includes(targetType)) return c.json({ error: 'bad_request', message: 'Choose what you are reporting.' }, 400)
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) return c.json({ error: 'bad_request', message: 'Choose a report reason.' }, 400)
  const achievementId = c.req.param('id')
  const post = await db.prepare(`SELECT id FROM achievements WHERE id = ?`).bind(achievementId).first<{ id: string }>()
  if (!post) return c.json({ error: 'not_found', message: 'Story not found.' }, 404)
  if (targetType === 'comment') {
    const comment = await db.prepare(`SELECT id FROM achievement_comments WHERE id = ? AND achievement_id = ?`).bind(targetId, achievementId).first<{ id: string }>()
    if (!comment) return c.json({ error: 'not_found', message: 'Comment not found.' }, 404)
  }
  if (targetType === 'photo') {
    const media = await db.prepare(`SELECT id FROM achievement_media WHERE id = ? AND achievement_id = ?`).bind(targetId, achievementId).first<{ id: string }>()
    if (!media) return c.json({ error: 'not_found', message: 'Photo not found.' }, 404)
  }
  const existing = await db
    .prepare(`SELECT id FROM story_reports WHERE reporter_sub = ? AND target_type = ? AND target_id = ?`)
    .bind(user.sub, targetType, targetId)
    .first<{ id: string }>()
  if (existing) return c.json({ ok: true, already: true })
  await db
    .prepare(`INSERT INTO story_reports (id, reporter_sub, target_type, target_id, achievement_id, reason, details, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)`)
    .bind(id(), user.sub, targetType, targetId, achievementId, reason, textOrNull(body.details, 500), now())
    .run()
  await recordModeration(db, user, 'report.created', targetType, targetId, achievementId, reason, { details: textOrNull(body.details, 500) })
  return c.json({ ok: true }, 201)
})

async function adminStoryGuard(c: Context<AppContext>): Promise<Response | null> {
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only admins can moderate stories.' }, 403)
  return null
}

/** Community Management: everything moderators need, in one read. */
export async function adminCommunity(c: Context<AppContext>) {
  const denied = await adminStoryGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const limit = Math.min(100, Math.max(1, Number(c.req.query('limit') ?? '50') || 50))
  const status = c.req.query('status') ?? ''
  const [reports, moderation, restrictions, hiddenPosts] = await db.batch([
    db
      .prepare(
        `SELECT r.*, h.name AS reporter_name, p.title AS post_title
         FROM story_reports r LEFT JOIN hikers h ON h.sub = r.reporter_sub
         LEFT JOIN achievements p ON p.id = r.achievement_id
         WHERE r.status = ? ORDER BY r.created_at DESC LIMIT ?`,
      )
      .bind('open', limit),
    db.prepare(`SELECT * FROM story_moderation_log ORDER BY created_at DESC LIMIT ?`).bind(limit),
    db
      .prepare(
        `SELECT r.*, h.name AS hiker_name FROM story_post_restrictions r
         LEFT JOIN hikers h ON h.sub = r.hiker_sub
         WHERE r.restricted_until > ? ORDER BY r.restricted_until DESC LIMIT ?`,
      )
      .bind(now(), limit),
    db
      .prepare(
        `SELECT a.id, a.title, a.author_sub, a.hidden_at, a.hidden_by, a.moderation_reason, a.created_at, h.name AS author_name
         FROM achievements a JOIN hikers h ON h.sub = a.author_sub
         WHERE a.hidden_at IS NOT NULL ORDER BY a.hidden_at DESC LIMIT ?`,
      )
      .bind(limit),
  ])
  const pending = status === 'pending'
    ? await db.prepare(`SELECT id, title, author_sub, category, created_at FROM achievements WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?`).bind(limit).all()
    : { results: [] }
  return c.json({
    reports: reports.results ?? [],
    moderation: moderation.results ?? [],
    restrictions: restrictions.results ?? [],
    hiddenPosts: hiddenPosts.results ?? [],
    pendingPosts: pending.results ?? [],
  })
}

/** Moderation actions on a post: hide, restore, remove, lock comments. */
achievements.post('/:id/moderate', async (c) => {
  const denied = await adminStoryGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const achievementId = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''
  const reason = textOrNull(body.reason, 500)
  const post = await db.prepare(`SELECT author_sub, title, status FROM achievements WHERE id = ?`).bind(achievementId).first<{ author_sub: string; title: string; status: string }>()
  if (!post) return c.json({ error: 'not_found', message: 'Story not found.' }, 404)
  const at = now()

  if (action === 'hide') {
    await db.prepare(`UPDATE achievements SET hidden_at = ?, hidden_by = ?, moderation_reason = ?, updated_at = ? WHERE id = ?`).bind(at, user.sub, reason, at, achievementId).run()
  } else if (action === 'restore') {
    await db.prepare(`UPDATE achievements SET hidden_at = NULL, hidden_by = NULL, moderation_reason = NULL, updated_at = ? WHERE id = ?`).bind(at, achievementId).run()
  } else if (action === 'remove') {
    await recordModeration(db, user, 'post.removed', 'post', achievementId, achievementId, reason, { title: post.title })
    await removeAchievement(db, c.env, achievementId)
    return c.json({ ok: true, removed: true })
  } else if (action === 'disable_comments' || action === 'enable_comments') {
    const value = action === 'disable_comments' ? 1 : 0
    await db.prepare(`UPDATE achievements SET comments_disabled = ?, updated_at = ? WHERE id = ?`).bind(value, at, achievementId).run()
  } else if (action === 'feature' || action === 'unfeature') {
    await db.prepare(`UPDATE achievements SET featured = ?, updated_at = ? WHERE id = ?`).bind(action === 'feature' ? 1 : 0, at, achievementId).run()
  } else {
    return c.json({ error: 'bad_request', message: 'Choose a moderation action.' }, 400)
  }

  await recordModeration(db, user, `post.${action}`, 'post', achievementId, achievementId, reason, { title: post.title })
  await recordAudit(db, { actor: user, action: `story.${action}`, targetType: 'post', targetId: achievementId, targetLabel: post.title, details: { reason } })
  if (post.author_sub !== user.sub) {
    await notifyStory(db, post.author_sub, 'notifyModeration', {
      type: 'story_moderation',
      title:
        action === 'hide'
          ? 'Your story was hidden by a moderator'
          : action === 'restore'
            ? 'Your story is visible again'
            : 'A moderator updated your story',
      body: reason ? `${post.title} — ${reason}` : post.title,
      link: `/achievements/${achievementId}`,
    }).catch(() => undefined)
  }
  return c.json({ ok: true, achievement: await loadAchievement(db, achievementId) })
})

/** Moderation actions on a comment: hide or restore. */
achievements.post('/:id/comments/:commentId/moderate', async (c) => {
  const denied = await adminStoryGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const action = typeof body.action === 'string' ? body.action : ''
  const reason = textOrNull(body.reason, 500)
  const comment = await db.prepare(`SELECT author_sub FROM achievement_comments WHERE id = ? AND achievement_id = ?`).bind(c.req.param('commentId'), c.req.param('id')).first<{ author_sub: string }>()
  if (!comment) return c.json({ error: 'not_found', message: 'Comment not found.' }, 404)
  if (action === 'hide') {
    await db.prepare(`UPDATE achievement_comments SET hidden_at = ? WHERE id = ?`).bind(now(), c.req.param('commentId')).run()
  } else if (action === 'restore') {
    await db.prepare(`UPDATE achievement_comments SET hidden_at = NULL WHERE id = ?`).bind(c.req.param('commentId')).run()
  } else if (action === 'remove') {
    await db.prepare(`DELETE FROM achievement_comment_likes WHERE comment_id = ?`).bind(c.req.param('commentId')).run()
    await db.prepare(`DELETE FROM achievement_comments WHERE id = ?`).bind(c.req.param('commentId')).run()
  } else {
    return c.json({ error: 'bad_request', message: 'Choose a moderation action.' }, 400)
  }
  await recordModeration(db, user, `comment.${action}`, 'comment', c.req.param('commentId'), c.req.param('id'), reason)
  if (comment.author_sub !== user.sub) {
    await notifyStory(db, comment.author_sub, 'notifyModeration', {
      type: 'story_moderation',
      title: action === 'hide' ? 'Your comment was hidden by a moderator' : 'A moderator updated your comment',
      body: reason ?? undefined,
      link: `/achievements/${c.req.param('id')}`,
    }).catch(() => undefined)
  }
  return c.json({ ok: true })
})

/** Restrict or lift a member's posting privileges, with a reason. */
achievements.post('/admin/restrict', async (c) => {
  const denied = await adminStoryGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const targetSub = typeof body.hikerSub === 'string' ? body.hikerSub : ''
  const days = Math.min(365, Math.max(1, Number(body.days ?? 7) || 7))
  const reason = textOrNull(body.reason, 500)
  const member = targetSub ? await storyHiker(db, targetSub) : null
  if (!member) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const at = now()
  if (body.lift === true) {
    await db.prepare(`DELETE FROM story_post_restrictions WHERE hiker_sub = ?`).bind(targetSub).run()
    await recordModeration(db, user, 'member.unrestricted', 'member', targetSub, null, reason)
    await notifyStory(db, targetSub, 'notifyModeration', { type: 'story_restriction_lifted', title: 'Your story posting privileges are restored', body: reason ?? undefined, link: '/achievements' }).catch(() => undefined)
    return c.json({ ok: true })
  }
  const until = at + days * 24 * 60 * 60 * 1000
  await db
    .prepare(
      `INSERT INTO story_post_restrictions (hiker_sub, restricted_until, reason, restricted_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(hiker_sub) DO UPDATE SET restricted_until = excluded.restricted_until, reason = excluded.reason, restricted_by = excluded.restricted_by, updated_at = excluded.updated_at`,
    )
    .bind(targetSub, until, reason, user.sub, at, at)
    .run()
  await recordModeration(db, user, 'member.restricted', 'member', targetSub, null, reason, { days })
  await recordAudit(db, { actor: user, action: 'story.restrict', targetType: 'member', targetId: targetSub, targetLabel: member.name, details: { days, reason } })
  await notifyStory(db, targetSub, 'notifyModeration', {
    type: 'story_restricted',
    title: 'Your posting privileges are temporarily restricted',
    body: reason ? `${reason} (for ${days} day${days === 1 ? '' : 's'})` : `For ${days} day${days === 1 ? '' : 's'}`,
    link: '/achievements',
  }).catch(() => undefined)
  return c.json({ ok: true, restrictedUntil: until })
})

/** Resolve the reports on one post. */
achievements.post('/admin/reports/resolve', async (c) => {
  const denied = await adminStoryGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const idValue = typeof body.reportId === 'string' ? body.reportId : ''
  const outcome = typeof body.outcome === 'string' ? body.outcome : 'actioned'
  if (!['actioned', 'dismissed'].includes(outcome)) return c.json({ error: 'bad_request', message: 'Choose an outcome.' }, 400)
  const report = await db.prepare(`SELECT achievement_id FROM story_reports WHERE id = ? AND status = 'open'`).bind(idValue).first<{ achievement_id: string }>()
  if (!report) return c.json({ error: 'not_found', message: 'Open report not found.' }, 404)
  const at = now()
  await db.prepare(`UPDATE story_reports SET status = ?, resolved_at = ?, resolved_by = ? WHERE id = ?`).bind(outcome, at, c.get('user').sub, idValue).run()
  await db.prepare(`UPDATE story_reports SET status = ?, resolved_at = ?, resolved_by = ? WHERE achievement_id = ? AND status = 'open' AND id <> ?`).bind(outcome, at, c.get('user').sub, report.achievement_id, idValue).run()
  await recordModeration(db, c.get('user'), 'report.resolved', 'report', idValue, report.achievement_id, textOrNull(body.reason, 500), { outcome })
  return c.json({ ok: true })
})

/** The member's own story preferences. */
export async function myPrefs(c: Context<AppContext>) {
  return c.json({ prefs: await storyPrefs(c.get('db'), c.get('user').sub) })
}

export async function putPrefs(c: Context<AppContext>) {
  const db = c.get('db')
  const user = c.get('user')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const current = await storyPrefs(db, user.sub)
  const pick = (key: keyof typeof current) => (typeof body[key] === 'boolean' ? (body[key] as boolean) : current[key])
  const next = {
    notifyLikes: pick('notifyLikes'),
    notifyComments: pick('notifyComments'),
    notifyReplies: pick('notifyReplies'),
    notifyMentions: pick('notifyMentions'),
    notifyModeration: pick('notifyModeration'),
    showLikedBy: pick('showLikedBy'),
    sharePostsPublicly: pick('sharePostsPublicly'),
  }
  const at = now()
  await db
    .prepare(
      `INSERT INTO story_member_prefs (hiker_sub, notify_likes, notify_comments, notify_replies, notify_mentions, notify_moderation, show_liked_by, share_posts_publicly, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(hiker_sub) DO UPDATE SET notify_likes = excluded.notify_likes, notify_comments = excluded.notify_comments,
         notify_replies = excluded.notify_replies, notify_mentions = excluded.notify_mentions,
         notify_moderation = excluded.notify_moderation, show_liked_by = excluded.show_liked_by,
         share_posts_publicly = excluded.share_posts_publicly, updated_at = excluded.updated_at`,
    )
    .bind(user.sub, next.notifyLikes ? 1 : 0, next.notifyComments ? 1 : 0, next.notifyReplies ? 1 : 0, next.notifyMentions ? 1 : 0, next.notifyModeration ? 1 : 0, next.showLikedBy ? 1 : 0, next.sharePostsPublicly ? 1 : 0, at)
    .run()
  return c.json({ prefs: next })
}

/** Member search for @mentions: display names only, never contact details. */
export async function memberSearch(c: Context<AppContext>) {
  const db = c.get('db')
  const q = (c.req.query('q') ?? '').trim()
  if (q.length < 2) return c.json({ members: [] })
  const rows = await db
    .prepare(
      `SELECT sub, name, date_of_birth, junior_status, junior_approved_at, registration_approval_status, registration_complete
       FROM hikers WHERE lower(name) LIKE ? ESCAPE '\\' ORDER BY name ASC LIMIT 10`,
    )
    .bind(likeContains(q.toLowerCase()))
    .all<HikerStoryRowLike>()
  const members = (rows.results ?? []).filter((row) => !storyBlockedRow(row))
  return c.json({ members: members.map((row) => ({ sub: row.sub, name: row.name })) })
}

type HikerStoryRowLike = {
  sub: string
  name: string
  date_of_birth: string | null
  junior_status: string | null
  junior_approved_at: number | null
  registration_approval_status: string | null
  registration_complete: number | null
}

function storyBlockedRow(row: HikerStoryRowLike): boolean {
  return storyBlocked(row as never)
}

/** Completed hikes the member attended, offered for "link this hike". */
export async function myHikes(c: Context<AppContext>) {
  const db = c.get('db')
  const rows = await db
    .prepare(
      `SELECT t.id, t.title, t.meet_at, tr.region
       FROM trips t JOIN trails tr ON tr.id = t.trail_id
       WHERE t.status = 'open' AND t.meet_at <= ?
         AND (EXISTS (SELECT 1 FROM hike_attendance a WHERE a.trip_id = t.id AND a.hiker_sub = ?)
              OR EXISTS (SELECT 1 FROM logs l WHERE l.trip_id = t.id AND l.hiker_sub = ?)
              OR t.organizer_sub = ?)
       ORDER BY t.meet_at DESC LIMIT 30`,
    )
    .bind(now(), c.get('user').sub, c.get('user').sub, c.get('user').sub)
    .all<{ id: string; title: string; meet_at: number; region: string | null }>()
  return c.json({
    hikes: (rows.results ?? []).map((row) => ({ id: row.id, title: row.title, meetAt: Number(row.meet_at), region: row.region ?? null })),
  })
}

/** Hike photo album: published story posts linked to one completed hike. */
export async function hikeAlbum(c: Context<AppContext>) {
  const db = c.get('db')
  const tripId = c.req.param('tripId')
  const trip = await db
    .prepare(
      `SELECT t.id, t.title, t.meet_at, tr.region, tr.emirate FROM trips t JOIN trails tr ON tr.id = t.trail_id WHERE t.id = ?`,
    )
    .bind(tripId)
    .first<{ id: string; title: string; meet_at: number; region: string | null; emirate: string | null }>()
  if (!trip) return c.json({ error: 'not_found', message: 'Hike not found.' }, 404)
  const posts = await db
    .prepare(
      `SELECT a.id, a.title, a.author_sub, a.created_at, h.name AS author_name,
              (SELECT COUNT(*) FROM achievement_reactions r WHERE r.achievement_id = a.id AND r.reaction = 'like') AS like_count
       FROM achievements a JOIN hikers h ON h.sub = a.author_sub
       WHERE a.trip_id = ? AND a.status = 'published' AND a.hidden_at IS NULL
       ORDER BY a.created_at DESC LIMIT 100`,
    )
    .bind(tripId)
    .all<Record<string, unknown>>()
  const postIds = (posts.results ?? []).map((row) => row.id as string)
  const mediaByPost = new Map<string, Record<string, unknown>[]>()
  if (postIds.length > 0) {
    const placeholders = postIds.map(() => '?').join(', ')
    const media = await db.prepare(`SELECT * FROM achievement_media WHERE achievement_id IN (${placeholders}) ORDER BY sort_order ASC`).bind(...postIds).all<Record<string, unknown>>()
    for (const row of media.results ?? []) {
      const bucket = mediaByPost.get(row.achievement_id as string) ?? []
      bucket.push(row)
      mediaByPost.set(row.achievement_id as string, bucket)
    }
  }
  return c.json({
    hike: { id: trip.id, title: trip.title, meetAt: Number(trip.meet_at), region: trip.region ?? null, emirate: trip.emirate ?? null },
    posts: (posts.results ?? []).map((row) => ({
      ...mapAchievementRow(
        { ...row, author_name: row.author_name, author_avatar: null, author_picture: null },
        mediaByPost.get(row.id as string) ?? [],
      ),
      likeCount: Number(row.like_count ?? 0),
    })),
  })
}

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

export function mapAchievementRow(row: Record<string, unknown>, media: Record<string, unknown>[]) {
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
    commentsDisabled: Number(row.comments_disabled ?? 0) === 1,
    hiddenAt: row.hidden_at ? Number(row.hidden_at) : null,
    moderationReason: (row.moderation_reason as string | null) ?? null,
    tripId: (row.trip_id as string | null) ?? null,
    trip: row.linked_trip_title
      ? {
          id: row.trip_id ?? null,
          title: row.linked_trip_title as string,
          meetAt: row.linked_trip_meet_at ? Number(row.linked_trip_meet_at) : null,
          region: (row.linked_trip_region as string | null) ?? null,
        }
      : null,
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
  const row = await db.prepare(`SELECT COUNT(*) AS c FROM achievement_comments WHERE achievement_id = ? AND hidden_at IS NULL`).bind(achievementId).first<{ c: number }>()
  return Number(row?.c ?? 0)
}

function mapComment(row: Record<string, unknown>) {
  return {
    id: row.id,
    body: row.body,
    parentId: row.parent_id ?? null,
    createdAt: Number(row.created_at),
    likeCount: Number(row.like_count ?? 0),
    likedByMe: Number(row.liked_by_me ?? 0) === 1,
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
  // Story rows that hang off the post go with it.
  await db.batch([
    db.prepare(`DELETE FROM story_mentions WHERE achievement_id = ?`).bind(achievementId),
    db.prepare(`DELETE FROM story_reports WHERE achievement_id = ?`).bind(achievementId),
    db.prepare(`DELETE FROM photo_contest_votes WHERE entry_id IN (SELECT id FROM photo_contest_entries WHERE achievement_id = ?)`).bind(achievementId),
    db.prepare(`DELETE FROM photo_contest_entries WHERE achievement_id = ?`).bind(achievementId),
  ]).catch(() => undefined)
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
