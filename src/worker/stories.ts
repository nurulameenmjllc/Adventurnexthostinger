import { createNotification } from './notifications-helper'
import { isUnder18 } from '../shared/junior'
import { STORY_REPORT_REASONS } from '../shared/stories'

/**
 * Shared helpers for the ADVENTURE STORIES feed, which lives on the existing
 * achievements records (see routes/achievements.ts). Everything here reads the
 * member's own choices first: a notification is only written when the member
 * has not switched that kind off.
 */

export type StoryPrefs = {
  notifyLikes: boolean
  notifyComments: boolean
  notifyReplies: boolean
  notifyMentions: boolean
  notifyModeration: boolean
  showLikedBy: boolean
  sharePostsPublicly: boolean
}

export const DEFAULT_STORY_PREFS: StoryPrefs = {
  notifyLikes: true,
  notifyComments: true,
  notifyReplies: true,
  notifyMentions: true,
  notifyModeration: true,
  showLikedBy: true,
  sharePostsPublicly: false,
}

function on(value: unknown, fallback = true): boolean {
  if (value === null || value === undefined) return fallback
  return Number(value) === 1
}

export async function storyPrefs(db: D1Database, sub: string): Promise<StoryPrefs> {
  const row = await db
    .prepare(`SELECT * FROM story_member_prefs WHERE hiker_sub = ?`)
    .bind(sub)
    .first<Record<string, unknown>>()
  if (!row) return { ...DEFAULT_STORY_PREFS }
  return {
    notifyLikes: on(row.notify_likes),
    notifyComments: on(row.notify_comments),
    notifyReplies: on(row.notify_replies),
    notifyMentions: on(row.notify_mentions),
    notifyModeration: on(row.notify_moderation),
    showLikedBy: on(row.show_liked_by),
    sharePostsPublicly: on(row.share_posts_publicly, false),
  }
}

/** Write a story notification to a member, unless they switched that kind off. */
export async function notifyStory(
  db: D1Database,
  recipientSub: string,
  kind: keyof StoryPrefs,
  input: { type: string; title: string; body?: string; link?: string },
): Promise<void> {
  if (!recipientSub) return
  const prefs = await storyPrefs(db, recipientSub)
  if (prefs[kind] === false) return
  await createNotification(db, {
    recipientSub,
    recipientRole: 'hiker',
    type: input.type,
    title: input.title,
    body: input.body ?? input.title,
    link: input.link ?? '/achievements',
  })
}

export interface HikerStoryRow {
  sub: string
  name: string
  date_of_birth: string | null
  junior_status: string | null
  junior_approved_at: number | null
  registration_approval_status: string | null
  registration_complete: number | null
}

/** The hiker row the story rules need; null when there is no such member. */
export async function storyHiker(db: D1Database, sub: string): Promise<HikerStoryRow | null> {
  return db
    .prepare(
      `SELECT sub, name, date_of_birth, junior_status, junior_approved_at,
              registration_approval_status, registration_complete
       FROM hikers WHERE sub = ?`,
    )
    .bind(sub)
    .first<HikerStoryRow>()
}

const JUNIOR_BLOCKED = new Set(['rejected', 'consent_withdrawn', 'suspended'])

/**
 * True while a member may not take part in the community feed at all: a
 * rejected/disabled registration, a suspended or consent-withdrawn Junior
 * Hiker, or a minor whose parent approval has not been granted. Adults and
 * approved Junior Hikers read as false.
 */
export function storyBlocked(row: HikerStoryRow | null): boolean {
  if (!row) return true
  const approval = (row.registration_approval_status ?? '').toLowerCase()
  if (approval === 'rejected' || approval === 'disabled' || approval === 'suspended' || approval === 'blocked') return true
  if (row.junior_status && JUNIOR_BLOCKED.has(row.junior_status)) return true
  if (isUnder18(row.date_of_birth) && row.junior_status === 'adult') return false
  if (isUnder18(row.date_of_birth)) {
    return !(row.junior_status === 'approved' || row.junior_status === 'admin_override' || row.junior_approved_at != null)
  }
  return false
}

/** True when the member is a minor (approved or not) — used for safeguarding. */
export function storyIsMinor(row: HikerStoryRow | null): boolean {
  if (!row) return false
  if (row.junior_status === 'adult') return isUnder18(row.date_of_birth)
  return isUnder18(row.date_of_birth) || (row.junior_status != null && row.junior_status !== 'adult')
}

/** True while an admin has restricted this member from posting/commenting. */
export async function storyPostingRestricted(db: D1Database, sub: string): Promise<boolean> {
  const row = await db
    .prepare(`SELECT restricted_until FROM story_post_restrictions WHERE hiker_sub = ?`)
    .bind(sub)
    .first<{ restricted_until: number }>()
  return !!row && Number(row.restricted_until) > Date.now()
}

export const REPORT_REASONS = STORY_REPORT_REASONS

/** Extract @mentions ("@Name" or "@[Name](sub)") and resolve them to members. */
export function parseMentionTexts(text: string): string[] {
  const found = new Set<string>()
  const bracketed = /@\[([^\]]+)\]\(([^)]+)\)/g
  let match: RegExpExecArray | null
  while ((match = bracketed.exec(text))) found.add(match[2].trim())
  // Greedy up to the end of the mention: a display name may be several words,
  // and the mention ends at punctuation or a sentence boundary.
  const plain = /@([A-Za-z][A-Za-z0-9 _.'-]{1,80}?)(?=$|[.,;:!?\n—–-]|\s+(?:and|but|with|for|the|a|an|to|in|on|at|next|today|tomorrow)\b)/g
  while ((match = plain.exec(text))) {
    const name = match[1].trim()
    if (name) found.add(name)
  }
  return [...found].slice(0, 20)
}

/**
 * Resolve mention tokens to other, taggable members. Disabled, suspended and
 * unapproved accounts are skipped, as is the author themselves. A bracketed
 * token carries the member sub directly; a plain token is matched by name.
 */
export async function resolveMentions(
  db: D1Database,
  authorSub: string,
  tokens: string[],
): Promise<Array<{ sub: string; name: string }>> {
  const out: Array<{ sub: string; name: string }> = []
  const seen = new Set<string>()
  for (const token of tokens) {
    if (!token || token === authorSub || seen.has(token)) continue
    let row: HikerStoryRow | null = null
    if (/^[a-zA-Z0-9_:.\-]{1,80}$/.test(token) && !token.includes(' ')) {
      row = await storyHiker(db, token)
    }
    if (!row) {
      row = await db
        .prepare(
          `SELECT sub, name, date_of_birth, junior_status, junior_approved_at,
                  registration_approval_status, registration_complete
           FROM hikers WHERE lower(name) = lower(?) LIMIT 1`,
        )
        .bind(token)
        .first<HikerStoryRow>()
    }
    if (!row || row.sub === authorSub || seen.has(row.sub)) continue
    if (storyBlocked(row)) continue
    seen.add(row.sub)
    out.push({ sub: row.sub, name: row.name })
  }
  return out
}

/** Record mentions and notify each mentioned member (best effort). */
export async function recordMentions(
  db: D1Database,
  input: {
    achievementId: string
    commentId: string | null
    authorSub: string
    authorName: string
    postTitle: string
    text: string
  },
): Promise<void> {
  const members = await resolveMentions(db, input.authorSub, parseMentionTexts(input.text))
  const at = Date.now()
  for (const member of members) {
    await db
      .prepare(`INSERT INTO story_mentions (id, achievement_id, comment_id, mentioned_sub, author_sub, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(crypto.randomUUID(), input.achievementId, input.commentId, member.sub, input.authorSub, at)
      .run()
    await notifyStory(db, member.sub, 'notifyMentions', {
      type: 'story_mention',
      title: `${input.authorName} mentioned you`,
      body: input.postTitle ? `In "${input.postTitle}"` : undefined,
      link: `/achievements/${input.achievementId}`,
    })
  }
}

/** One row in the moderation history. Never throws. */
export async function recordModeration(
  db: D1Database,
  actor: { sub?: string | null; email?: string | null } | null,
  action: string,
  targetType: string,
  targetId: string,
  achievementId: string | null,
  reason: string | null,
  details?: Record<string, unknown>,
): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO story_moderation_log (id, actor_sub, actor_email, action, target_type, target_id, achievement_id, reason, details, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        actor?.sub ?? null,
        (actor?.email ?? '').trim() || 'unknown',
        action,
        targetType,
        targetId,
        achievementId,
        reason,
        details ? JSON.stringify(details) : null,
        Date.now(),
      )
      .run()
  } catch (error) {
    console.error('[stories] could not record moderation', error)
  }
}

const DUPLICATE_WINDOW_MS = 60_000

/** True when the same member posted identical text on this post very recently. */
export async function isDuplicateComment(db: D1Database, sub: string, achievementId: string, text: string): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM achievement_comments
       WHERE author_sub = ? AND achievement_id = ? AND body = ? AND created_at > ? LIMIT 1`,
    )
    .bind(sub, achievementId, text, Date.now() - DUPLICATE_WINDOW_MS)
    .first<{ id: string }>()
  return Boolean(row)
}

export async function isDuplicatePost(db: D1Database, sub: string, title: string, description: string | null): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT id FROM achievements
       WHERE author_sub = ? AND title = ? AND COALESCE(description, '') = ? AND created_at > ? AND status <> 'rejected' LIMIT 1`,
    )
    .bind(sub, title, description ?? '', Date.now() - DUPLICATE_WINDOW_MS)
    .first<{ id: string }>()
  return Boolean(row)
}
