import { DatabaseSync } from 'node:sqlite'
import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import { ensureSchema } from '../db'
import type { AppContext, Env } from '../env'
import { sqliteD1 } from '../test-d1'
import { achievements, adminCommunity, hikeAlbum, listAchievements, memberSearch, myHikes, myPrefs, putPrefs } from './achievements'

/**
 * ADVENTURE STORIES checks: posting rules, one-like-per-member, comments and
 * replies, mentions, reports, moderation, restrictions, and the Junior
 * safeguards. Photo of the Month has its own suite (photo-month.test.ts). Runs against an in-memory test database.
 */

const ENV = { ADMIN_EMAILS: 'admin@example.com' } as unknown as Env
const ORIGIN = 'https://adventurnext.example.com'

function appFor(db: DatabaseSync) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', sqliteD1(db))
    const sub = c.req.header('x-test-sub')
    if (sub) c.set('user', { sub, email: c.req.header('x-test-email') ?? `${sub}@example.com` } as never)
    await next()
  })
  // The literal-segment reads live at the index level (before the :id
  // permalink) in production; mount them here the same way so a 404 or a
  // shadowed route fails the test, not only the deployed site.
  app.get('/api/achievements/me/prefs', myPrefs)
  app.put('/api/achievements/me/prefs', putPrefs)
  app.get('/api/achievements/me/hikes', myHikes)
  app.get('/api/achievements/members/search', memberSearch)
  app.get('/api/achievements/hike/:tripId/album', hikeAlbum)
  app.get('/api/achievements/admin/community', adminCommunity)
  app.get('/api/achievements', listAchievements)
  app.route('/api/achievements', achievements)
  return app
}

async function seeded() {
  const db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const insertHiker = (sub: string, name: string, extra: Record<string, unknown> = {}) => {
    const columns = Object.keys(extra)
    const placeholders = columns.map(() => '?').join(', ')
    const sql = `INSERT INTO hikers (sub, name, created_at, updated_at${columns.length ? `, ${columns.join(', ')}` : ''}) VALUES (?, ?, 1, 1${columns.length ? `, ${placeholders}` : ''})`
    ;(db.prepare(sql) as any).run(sub, name, ...Object.values(extra))
  }
  insertHiker('priya-1', 'Priya Parent')
  insertHiker('sam-1', 'Sam Trekker')
  insertHiker('kid-1', 'Jamie Junior', { date_of_birth: '2016-01-01', junior_status: 'approved' })
  insertHiker('admin-1', 'Admin Amy', {})
  return db
}

const as = (sub: string, email?: string) => ({ 'x-test-sub': sub, 'x-test-email': email ?? `${sub}@example.com` })
const adminHeaders = as('admin-1', 'admin@example.com')
const url = (path: string) => `${ORIGIN}${path}`
const jsonInit = (headers: Record<string, string>, body: unknown, method = 'POST'): RequestInit => ({
  method,
  headers: { ...headers, 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

async function createPost(db: DatabaseSync, over: Record<string, unknown> = {}) {
  const response = await appFor(db).request(
    url('/api/achievements'),
    jsonInit(as('priya-1'), {
      title: 'Sunrise over Jebel Jais',
      body: 'A golden morning with the Friday crew above the clouds.',
      category: 'mountain_nature',
      ...over,
    }),
    ENV,
  )
  expect(response.status).toBe(201)
  const body = (await response.json().catch(() => ({}))) as { achievement?: { id: string }; message?: string; error?: string }
  expect(body.achievement?.id, JSON.stringify(body)).toBeTruthy()
  return body.achievement!.id
}

async function publish(db: DatabaseSync, id: string) {
  const response = await appFor(db).request(
    url(`/api/achievements/${id}/approve`),
    jsonInit(adminHeaders, { approved: true }, 'PATCH'),
    ENV,
  )
  const text = await response.clone().text().catch(() => '')
  expect(response.status, text).toBe(200)
}

function count(db: DatabaseSync, sql: string, ...binds: unknown[]) {
  const row = (db.prepare(sql) as any).get(...binds) as { c: number } | undefined
  return Number(row?.c ?? 0)
}

describe('creating Adventure Stories', () => {
  it('creates a post as pending with a normalised category', async () => {
    const db = await seeded()
    const id = await createPost(db, { category: 'hiking' })
    const row = (db.prepare(`SELECT status, category FROM achievements WHERE id = ?`) as any).get(id) as { status: string; category: string }
    expect(row.status).toBe('pending')
    expect(row.category).toBe('hiking_memories')
  })

  it('rejects a duplicate post inside the duplicate window', async () => {
    const db = await seeded()
    await createPost(db)
    const second = await appFor(db).request(
      url('/api/achievements'),
      jsonInit(as('priya-1'), { title: 'Sunrise over Jebel Jais', body: 'A golden morning with the Friday crew above the clouds.', category: 'mountain_nature' }),
      ENV,
    )
    expect(second.status).toBe(409)
  })

  it('requires parent confirmation before a Junior shares photographs', async () => {
    const db = await seeded()
    const without = await appFor(db).request(
      url('/api/achievements'),
      jsonInit(as('kid-1'), { title: 'My first wadi walk', body: 'We saw frogs and slippery rocks.', category: 'hiking_memories', hasPhotos: true }),
      ENV,
    )
    expect(without.status).toBeGreaterThanOrEqual(400)
    const withParent = await appFor(db).request(
      url('/api/achievements'),
      jsonInit(as('kid-1'), { title: 'My first wadi walk', body: 'We saw frogs and slippery rocks.', category: 'hiking_memories', hasPhotos: true, parentConfirmed: true }),
      ENV,
    )
    expect(withParent.status).toBe(201)
  })

  it('blocks a suspended Junior from posting', async () => {
    const db = await seeded()
    ;(db.prepare(`UPDATE hikers SET junior_status = 'suspended' WHERE sub = 'kid-1'`) as any).run()
    const response = await appFor(db).request(
      url('/api/achievements'),
      jsonInit(as('kid-1'), { title: 'Hello', body: 'A perfectly nice story.', category: 'hiking_memories' }),
      ENV,
    )
    expect(response.status).toBe(403)
  })
})

describe('likes, comments and mentions', () => {
  it('keeps one active like per member and can remove it', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const like = () =>
      appFor(db).request(url(`/api/achievements/${id}/reaction`), jsonInit(as('sam-1'), { reaction: 'like' }, 'PUT'), ENV)
    const first = await like()
    expect(first.status).toBe(200)
    await like()
    await like()
    expect(count(db, `SELECT COUNT(*) AS c FROM achievement_reactions WHERE achievement_id = ? AND hiker_sub = 'sam-1'`, id)).toBe(1)
    const unlike = await appFor(db).request(url(`/api/achievements/${id}/reaction`), jsonInit(as('sam-1'), { reaction: null }, 'PUT'), ENV)
    expect(unlike.status).toBe(200)
    expect(count(db, `SELECT COUNT(*) AS c FROM achievement_reactions WHERE achievement_id = ? AND hiker_sub = 'sam-1'`, id)).toBe(0)
  })

  it('records a comment, a reply and a mention notification', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const commented = await appFor(db).request(
      url(`/api/achievements/${id}/comments`),
      jsonInit(as('sam-1'), { body: 'Beautiful morning, @Priya Parent — count me in next time!' }),
      ENV,
    )
    expect(commented.status).toBe(201)
    const commentId = ((await commented.json()) as { comment: { id: string } }).comment.id
    expect(count(db, `SELECT COUNT(*) AS c FROM story_mentions WHERE achievement_id = ? AND mentioned_sub = 'priya-1'`, id)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS c FROM notifications WHERE recipient_sub = 'priya-1' AND type = 'story_comment'`)).toBe(1)
    expect(count(db, `SELECT COUNT(*) AS c FROM notifications WHERE recipient_sub = 'priya-1' AND type = 'story_mention'`)).toBe(1)

    const reply = await appFor(db).request(
      url(`/api/achievements/${id}/comments`),
      jsonInit(as('priya-1'), { body: 'You would love it, Sam!', parentId: commentId }),
      ENV,
    )
    expect(reply.status).toBe(201)
    expect(count(db, `SELECT COUNT(*) AS c FROM notifications WHERE recipient_sub = 'sam-1' AND type = 'story_reply'`)).toBe(1)
  })

  it('rejects a duplicate comment inside the duplicate window', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const post = () => appFor(db).request(url(`/api/achievements/${id}/comments`), jsonInit(as('sam-1'), { body: 'Lovely shot!' }), ENV)
    expect((await post()).status).toBe(201)
    expect((await post()).status).toBe(409)
  })

  it('lets a member edit their own comment only', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const created = await appFor(db).request(url(`/api/achievements/${id}/comments`), jsonInit(as('sam-1'), { body: 'First version' }), ENV)
    const commentId = ((await created.json()) as { comment: { id: string } }).comment.id
    const stranger = await appFor(db).request(
      url(`/api/achievements/${id}/comments/${commentId}`),
      jsonInit(as('priya-1'), { body: 'Hijacked' }, 'PATCH'),
      ENV,
    )
    expect(stranger.status).toBe(403)
    const own = await appFor(db).request(
      url(`/api/achievements/${id}/comments/${commentId}`),
      jsonInit(as('sam-1'), { body: 'Edited version' }, 'PATCH'),
      ENV,
    )
    expect(own.status).toBe(200)
    const row = (db.prepare(`SELECT body FROM achievement_comments WHERE id = ?`) as any).get(commentId) as { body: string }
    expect(row.body).toBe('Edited version')
  })

  it('likes a comment once per member', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const created = await appFor(db).request(url(`/api/achievements/${id}/comments`), jsonInit(as('sam-1'), { body: 'Great story' }), ENV)
    const commentId = ((await created.json()) as { comment: { id: string } }).comment.id
    const like = () => appFor(db).request(url(`/api/achievements/${id}/comments/${commentId}/like`), { method: 'PUT', headers: as('priya-1') }, ENV)
    const first = await like()
    expect(first.status).toBe(200)
    expect(((await first.json()) as { liked: boolean }).liked).toBe(true)
    expect(count(db, `SELECT COUNT(*) AS c FROM achievement_comment_likes WHERE comment_id = ?`, commentId)).toBe(1)
    // A second tap removes the like; a third adds exactly one back.
    expect((await like()).status).toBe(200)
    expect(count(db, `SELECT COUNT(*) AS c FROM achievement_comment_likes WHERE comment_id = ?`, commentId)).toBe(0)
    expect((await like()).status).toBe(200)
    expect(count(db, `SELECT COUNT(*) AS c FROM achievement_comment_likes WHERE comment_id = ?`, commentId)).toBe(1)
  })
})

describe('reports and moderation', () => {
  it('files a report once per member and target', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const report = () =>
      appFor(db).request(url(`/api/achievements/${id}/report`), jsonInit(as('sam-1'), { targetType: 'post', targetId: id, reason: 'Spam' }), ENV)
    expect((await report()).status).toBe(201)
    const again = await report()
    expect(again.status).toBe(200)
    expect(count(db, `SELECT COUNT(*) AS c FROM story_reports WHERE achievement_id = ?`, id)).toBe(1)
  })

  it('hides and restores a post, and a member cannot moderate', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const memberAttempt = await appFor(db).request(url(`/api/achievements/${id}/moderate`), jsonInit(as('sam-1'), { action: 'hide' }), ENV)
    expect(memberAttempt.status).toBe(403)
    const hidden = await appFor(db).request(url(`/api/achievements/${id}/moderate`), jsonInit(adminHeaders, { action: 'hide', reason: 'Needs a tidy-up' }), ENV)
    expect(hidden.status).toBe(200)
    const row = (db.prepare(`SELECT hidden_at, moderation_reason FROM achievements WHERE id = ?`) as any).get(id) as { hidden_at: number | null; moderation_reason: string }
    expect(row.hidden_at).not.toBeNull()
    expect(row.moderation_reason).toBe('Needs a tidy-up')
    expect(count(db, `SELECT COUNT(*) AS c FROM story_moderation_log WHERE target_id = ?`, id)).toBeGreaterThan(0)
    const restored = await appFor(db).request(url(`/api/achievements/${id}/moderate`), jsonInit(adminHeaders, { action: 'restore' }), ENV)
    expect(restored.status).toBe(200)
    const after = (db.prepare(`SELECT hidden_at FROM achievements WHERE id = ?`) as any).get(id) as { hidden_at: number | null }
    expect(after.hidden_at).toBeNull()
  })

  it('restricts posting for a period and lifts it again', async () => {
    const db = await seeded()
    const restricted = await appFor(db).request(
      url('/api/achievements/admin/restrict'),
      jsonInit(adminHeaders, { hikerSub: 'sam-1', days: 7, reason: 'Spamming comments' }),
      ENV,
    )
    expect(restricted.status).toBe(200)
    const blocked = await appFor(db).request(
      url('/api/achievements'),
      jsonInit(as('sam-1'), { title: 'Buy my stuff', body: 'Shameless promotion here.', category: 'social_events' }),
      ENV,
    )
    expect(blocked.status).toBe(403)
    const lifted = await appFor(db).request(
      url('/api/achievements/admin/restrict'),
      jsonInit(adminHeaders, { hikerSub: 'sam-1', lift: true }),
      ENV,
    )
    expect(lifted.status).toBe(200)
    const allowed = await appFor(db).request(
      url('/api/achievements'),
      jsonInit(as('sam-1'), { title: 'A proper story', body: 'No photos this time, just words.', category: 'social_events' }),
      ENV,
    )
    expect(allowed.status).toBe(201)
  })

  it('disables comments on a post', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    await appFor(db).request(url(`/api/achievements/${id}/moderate`), jsonInit(adminHeaders, { action: 'disable_comments' }), ENV)
    const attempt = await appFor(db).request(url(`/api/achievements/${id}/comments`), jsonInit(as('sam-1'), { body: 'Anyone there?' }), ENV)
    expect(attempt.status).toBe(403)
  })
})

describe('feed search and member view', () => {
  it('treats % and _ in search as literal text, not wildcards', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    const search = (q: string) => appFor(db).request(url(`/api/achievements?search=${encodeURIComponent(q)}`), { headers: as('sam-1') }, ENV)
    // No story contains a literal % or _, so both searches must find nothing.
    // Before the escape fix, both matched every published story.
    const pct = await search('%')
    expect(((await pct.json()) as { total: number }).total).toBe(0)
    const underscore = await search('_')
    expect(((await underscore.json()) as { total: number }).total).toBe(0)
    // A plain word still finds the story, and a miss finds nothing.
    const word = await search('Sunrise')
    expect(((await word.json()) as { total: number }).total).toBeGreaterThanOrEqual(1)
  })

  it('answers a hidden member view with total 0 and hasMore false', async () => {
    const db = await seeded()
    const id = await createPost(db)
    await publish(db, id)
    // Priya has not opted to share her posts on her profile (the default), so
    // Sam's member view is empty with a zero total, not [] with hasMore=true.
    const other = await appFor(db).request(url('/api/achievements?author=priya-1'), { headers: as('sam-1') }, ENV)
    const body = (await other.json()) as { achievements: unknown[]; total: number; hasMore: boolean }
    expect(body.achievements).toHaveLength(0)
    expect(body.total).toBe(0)
    expect(body.hasMore).toBe(false)
    // Priya herself still sees her story.
    const self = await appFor(db).request(url('/api/achievements?author=priya-1'), { headers: as('priya-1') }, ENV)
    const selfBody = (await self.json()) as { total: number }
    expect(selfBody.total).toBeGreaterThanOrEqual(1)
  })
})

describe('preferences and member search', () => {
  it('saves and reads back story preferences', async () => {
    const db = await seeded()
    const saved = await appFor(db).request(
      url('/api/achievements/me/prefs'),
      jsonInit(as('priya-1'), { notifyLikes: false, showLikedBy: false }, 'PUT'),
      ENV,
    )
    expect(saved.status).toBe(200)
    const read = await appFor(db).request(url('/api/achievements/me/prefs'), { headers: as('priya-1') }, ENV)
    const body = (await read.json()) as { prefs: { notifyLikes: boolean; showLikedBy: boolean; notifyComments: boolean } }
    expect(body.prefs.notifyLikes).toBe(false)
    expect(body.prefs.showLikedBy).toBe(false)
    expect(body.prefs.notifyComments).toBe(true)
  })

  it('finds members by display name without exposing contact details', async () => {
    const db = await seeded()
    const response = await appFor(db).request(url('/api/achievements/members/search?q=Priya'), { headers: as('sam-1') }, ENV)
    expect(response.status).toBe(200)
    const body = (await response.json()) as { members: { sub: string; name: string; email?: string }[] }
    expect(body.members).toHaveLength(1)
    expect(body.members[0].name).toBe('Priya Parent')
    expect(body.members[0].email).toBeUndefined()
  })

  it('does not offer a suspended account for mentions', async () => {
    const db = await seeded()
    ;(db.prepare(`UPDATE hikers SET registration_approval_status = 'disabled' WHERE sub = 'priya-1'`) as any).run()
    const response = await appFor(db).request(url('/api/achievements/members/search?q=Priya'), { headers: as('sam-1') }, ENV)
    const body = (await response.json()) as { members: unknown[] }
    expect(body.members).toHaveLength(0)
  })
})
