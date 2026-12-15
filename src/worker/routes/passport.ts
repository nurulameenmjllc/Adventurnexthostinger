import { Hono } from 'hono'

import { isAdminUser, isMasterAdmin } from '../admin'
import { privateJson } from '../auth'
import { recordAudit } from '../audit'
import { now } from '../db'
import type { AppContext } from '../env'
import { DEFAULT_PASSPORT_RULES, loadPassport, publicPassport, publicPassportStats } from '../passport'

export const passport = new Hono<AppContext>()

interface HikerRow {
  sub: string
  name: string
  picture: string | null
  avatar_key: string | null
  membership_number: string | null
  created_at: number
  registered_at: number | null
}

const HIKER_SELECT = `SELECT sub, name, picture, avatar_key, membership_number, created_at, registered_at FROM hikers WHERE sub = ?`

async function hikerRow(db: D1Database, sub: string): Promise<HikerRow | null> {
  return db.prepare(HIKER_SELECT).bind(sub).first<HikerRow>()
}

/** The public shape of the member's own identity inside a passport. */
function identity(row: HikerRow) {
  return {
    sub: row.sub,
    name: row.name,
    picture: row.picture,
    avatarKey: row.avatar_key,
    membershipNumber: row.membership_number,
    joinedAt: Number(row.registered_at ?? row.created_at),
    /** The passport starts on the day the member joined: there is no separate issue step. */
    issuedAt: Number(row.created_at),
  }
}

async function shareSettings(db: D1Database, sub: string) {
  const row = await db
    .prepare(`SELECT token, show_photo, show_membership_number, show_history, enabled_at FROM passport_shares WHERE hiker_sub = ?`)
    .bind(sub)
    .first<Record<string, unknown>>()
  if (!row) return { token: null as string | null, showPhoto: true, showMembershipNumber: false, showHistory: true }
  return {
    token: String(row.token),
    showPhoto: Number(row.show_photo) === 1,
    showMembershipNumber: Number(row.show_membership_number) === 1,
    showHistory: Number(row.show_history) === 1,
  }
}

/** The signed-in member's own passport. */
passport.get('/', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const row = await hikerRow(db, sub)
  if (!row) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const [data, share] = await Promise.all([loadPassport(db, sub), shareSettings(db, sub)])
  return privateJson(c, { identity: identity(row), ...data, share })
})

/** The share switches for the signed-in member. */
passport.get('/share', async (c) => {
  return privateJson(c, await shareSettings(c.get('db'), c.get('user').sub))
})

/**
 * Turning sharing on creates a random link token; turning it off forgets the
 * token, so an old link stops working instead of quietly staying readable.
 */
passport.post('/share', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const enabled = body.enabled !== false
  if (!enabled) {
    await db.prepare(`DELETE FROM passport_shares WHERE hiker_sub = ?`).bind(sub).run()
    return privateJson(c, { token: null, showPhoto: true, showMembershipNumber: false, showHistory: true })
  }
  const showPhoto = body.showPhoto !== false
  const showMembershipNumber = body.showMembershipNumber === true
  const showHistory = body.showHistory !== false
  const existing = await db.prepare(`SELECT token FROM passport_shares WHERE hiker_sub = ?`).bind(sub).first<{ token: string }>()
  const token = existing?.token ?? crypto.randomUUID().replace(/-/g, '')
  const at = now()
  await db
    .prepare(
      `INSERT INTO passport_shares (hiker_sub, token, show_photo, show_membership_number, show_history, enabled_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(hiker_sub) DO UPDATE SET
         token = excluded.token, show_photo = excluded.show_photo,
         show_membership_number = excluded.show_membership_number,
         show_history = excluded.show_history, updated_at = excluded.updated_at`,
    )
    .bind(sub, token, showPhoto ? 1 : 0, showMembershipNumber ? 1 : 0, showHistory ? 1 : 0, existing ? now() : at, at)
    .run()
  return privateJson(c, { token, showPhoto, showMembershipNumber, showHistory })
})

/** Admins see a member's passport for support; nobody else may. */
passport.get('/admin/overview', async (c) => {
  const db = c.get('db')
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only admins can review passports.' }, 403)
  }
  const rows = await db
    .prepare(
      `SELECT h.sub, h.name, h.membership_number, h.created_at,
              (SELECT COUNT(*) FROM logs l WHERE l.hiker_sub = h.sub) AS logs,
              (SELECT COUNT(*) FROM hike_attendance a JOIN trips p ON p.id = a.trip_id
                 WHERE a.hiker_sub = h.sub AND p.status = 'open' AND p.completed_at IS NOT NULL) AS marks,
              (SELECT COUNT(*) FROM logs l WHERE l.hiker_sub = h.sub AND COALESCE(l.distance_km, 0) <= 0) AS logs_without_distance
       FROM hikers h ORDER BY lower(h.name) ASC LIMIT 200`,
    )
    .all<Record<string, unknown>>()
  const members = (rows.results ?? []).map((row) => ({
    sub: String(row.sub),
    name: String(row.name),
    membershipNumber: (row.membership_number as string | null) ?? null,
    joinedAt: Number(row.created_at),
    logs: Number(row.logs ?? 0),
    marks: Number(row.marks ?? 0),
    logsWithoutDistance: Number(row.logs_without_distance ?? 0),
  }))
  return privateJson(c, {
    members,
    needingReview: members.filter((member) => member.logsWithoutDistance > 0).length,
  })
})

/** The live rules: labels from code, thresholds from the table. */
passport.get('/admin/rules', async (c) => {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only admins can read passport rules.' }, 403)
  }
  const db = c.get('db')
  const rows = await db.prepare(`SELECT key, threshold FROM passport_rules`).all<{ key: string; threshold: number }>()
  const stored = new Map((rows.results ?? []).map((row) => [row.key, Number(row.threshold)]))
  return privateJson(c, {
    rules: DEFAULT_PASSPORT_RULES.map((rule) => ({ ...rule, threshold: stored.get(rule.key) ?? rule.threshold })),
  })
})

/** Only the master admin changes a threshold, and every change is audited. */
passport.patch('/admin/rules', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only the master admin can change achievement rules.' }, 403)
  }
  const body = (await c.req.json<{ rules?: { key?: string; threshold?: number }[] }>().catch(() => ({}))) as {
    rules?: { key?: string; threshold?: number }[]
  }
  const updates = (body.rules ?? []).filter((rule) => typeof rule.key === 'string' && Number.isFinite(Number(rule.threshold)))
  if (!updates.length) return c.json({ error: 'bad_request', message: 'Send the rules to change.' }, 400)
  const known = new Set(DEFAULT_PASSPORT_RULES.map((rule) => rule.key))
  const changed: { key: string; threshold: number }[] = []
  for (const update of updates) {
    const key = String(update.key)
    if (!known.has(key)) continue
    const threshold = Math.round(Number(update.threshold))
    if (threshold < 1 || threshold > 100000) continue
    await db
      .prepare(
        `INSERT INTO passport_rules (key, threshold, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET threshold = excluded.threshold, updated_at = excluded.updated_at`,
      )
      .bind(key, threshold, now())
      .run()
    changed.push({ key, threshold })
  }
  if (!changed.length) return c.json({ error: 'bad_request', message: 'No known rule was sent.' }, 400)
  await recordAudit(db, {
    actor: user,
    action: 'passport.rules.update',
    targetType: 'passport',
    targetId: 'rules',
    details: { changed },
  })
  return privateJson(c, { ok: true, changed })
})

/**
 * Rebuilds a member's passport after an authorised correction. The figures are
 * derived on every read anyway, so this records the review and re-awards
 * achievements from the corrected records.
 */
passport.post('/admin/recompute/:sub', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only admins can rebuild a passport.' }, 403)
  }
  const sub = c.req.param('sub')
  const row = await hikerRow(db, sub)
  if (!row) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const data = await loadPassport(db, sub)
  await recordAudit(db, {
    actor: user,
    action: 'passport.recompute',
    targetType: 'hiker',
    targetId: sub,
    targetLabel: row.name,
    details: { hikes: data.stats.hikes, distanceKm: data.stats.distanceKm, elevationM: data.stats.elevationM },
  })
  return privateJson(c, { ok: true, stats: data.stats })
})

/** An admin opens any member's passport; a member may open only their own. */
passport.get('/:sub', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const sub = c.req.param('sub')
  const admin = isAdminUser(c.env, user)
  if (!admin && user.sub !== sub) {
    return c.json({ error: 'forbidden', message: 'You can only open your own passport.' }, 403)
  }
  const row = await hikerRow(db, sub)
  if (!row) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const [data, share] = await Promise.all([loadPassport(db, sub), shareSettings(db, sub)])
  return privateJson(c, { identity: identity(row), ...data, share, ...(admin ? {} : { issues: [] }) })
})


/** Favourite badges (max 5) and the notification switch for the signed-in member. */
passport.patch('/badges/prefs', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const existing = await db.prepare(`SELECT favourite_keys, notify_badges FROM passport_badge_prefs WHERE hiker_sub = ?`).bind(sub).first<{ favourite_keys: string; notify_badges: number }>()
  let favourites: string[] = []
  try { const p = JSON.parse(existing?.favourite_keys ?? '[]'); if (Array.isArray(p)) favourites = p.filter((x): x is string => typeof x === 'string') } catch { /* empty */ }
  if (Array.isArray(body.favourites)) {
    const known = new Set(DEFAULT_PASSPORT_RULES.map((r) => r.key))
    favourites = [...new Set(body.favourites.filter((x): x is string => typeof x === 'string' && known.has(x)))].slice(0, 5)
  }
  const notify = typeof body.notifyBadges === 'boolean' ? (body.notifyBadges ? 1 : 0) : (existing?.notify_badges ?? 1)
  const at = now()
  await db.prepare(
    `INSERT INTO passport_badge_prefs (hiker_sub, favourite_keys, notify_badges, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(hiker_sub) DO UPDATE SET favourite_keys = excluded.favourite_keys, notify_badges = excluded.notify_badges, updated_at = excluded.updated_at`,
  ).bind(sub, JSON.stringify(favourites), notify, at).run()
  if (notify === 1) {
    // Turning notifications back on must not replay every old award: mark any
    // still-unnotified award as seen silently.
    await db.prepare(`UPDATE passport_achievements SET notified_at = ? WHERE hiker_sub = ? AND notified_at IS NULL AND revoked_at IS NULL`).bind(at, sub).run()
  }
  return privateJson(c, { favourites, notifyBadges: notify === 1 })
})

/** Publish a badge celebration to Adventure Stories, only on the member's tap. */
passport.post('/badges/:key/celebrate', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const key = c.req.param('key')
  const hiker = await hikerRow(db, sub)
  if (!hiker) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const data = await loadPassport(db, sub)
  const badge = data.badges.find((b) => b.key === key)
  if (!badge) return c.json({ error: 'not_earned', message: 'This badge has not been earned yet.' }, 400)
  const existing = await db.prepare(`SELECT achievement_id FROM passport_badge_celebrations WHERE hiker_sub = ? AND badge_key = ?`).bind(sub, key).first<{ achievement_id: string }>()
  if (existing) return privateJson(c, { ok: true, already: true, achievementId: existing.achievement_id })
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  if (body.consent !== true) return c.json({ error: 'consent_required', message: 'Sharing a celebration needs your consent.' }, 400)
  const achId = crypto.randomUUID()
  const at = now()
  const title = `Congratulations! ${hiker.name} has earned the ADVENTUR NEXT ${badge.label} badge!`
  await db.batch([
    db.prepare(
      `INSERT INTO achievements (id, author_sub, title, category, description, achieved_on, status, featured, created_at, updated_at)
       VALUES (?, ?, ?, 'achievement', ?, ?, 'pending', 0, ?, ?)`,
    ).bind(achId, sub, title, `${badge.detail} Earned on ${badge.earnedOn}. LIVE \u2022 LOVE \u2022 HIKE`, badge.earnedOn, at, at),
    db.prepare(`INSERT OR IGNORE INTO passport_badge_celebrations (hiker_sub, badge_key, achievement_id, created_at) VALUES (?, ?, ?, ?)`).bind(sub, key, achId, at),
  ])
  await recordAudit(db, { actor: c.get('user'), action: 'badge.celebrate', targetType: 'badge', targetId: key, targetLabel: badge.label, details: { achievementId: achId } })
  return privateJson(c, { ok: true, achievementId: achId, status: 'pending' }, 201)
})

export const BUNDLED_BADGE_ARTWORK: Record<string, string> = {
  'nature-guardian': 'nature-guardian',
  'trail-protector': 'trail-protector',
  'wadi-guardian': 'wadi-guardian',
  'mountain-caretaker': 'mountain-caretaker',
  'eco-explorer': 'eco-explorer',
  'env-champion': 'env-champion',
}

passport.get('/badges/:key/artwork', async (c) => {
  const db = c.get('db')
  const key = c.req.param('key')
  if (!DEFAULT_PASSPORT_RULES.some((r) => r.key === key)) return c.json({ error: 'not_found' }, 404)
  const row = await db.prepare(`SELECT artwork_key, active FROM passport_rules WHERE key = ?`).bind(key).first<{ artwork_key: string | null; active: number }>()
  if (!row?.artwork_key || !c.env.FILES) {
    const bundled = BUNDLED_BADGE_ARTWORK[key]
    if (bundled) return c.redirect(`/badges/${bundled}.svg`, 302)
    return c.json({ error: 'not_found', message: 'No artwork for this badge yet.' }, 404)
  }
  const obj = await c.env.FILES.get(row.artwork_key)
  if (!obj) return c.json({ error: 'not_found' }, 404)
  const headers = new Headers()
  obj.writeHttpMetadata(headers)
  headers.set('etag', obj.httpEtag)
  headers.set('Cache-Control', 'public, max-age=86400')
  return new Response(obj.body, { headers })
})

/** Master Admin: list definitions, earners and supporting records. */
passport.get('/admin/badges', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the master admin can manage badges.' }, 403)
  const db = c.get('db')
  const { loadRuleStates: loadStates } = await import('../passport')
  const { rules, stored } = await loadStates(db)
  const earners = await db.prepare(
    `SELECT a.key, COUNT(*) AS earners FROM passport_achievements a WHERE a.revoked_at IS NULL GROUP BY a.key`,
  ).all<{ key: string; earners: number }>()
  const earnerCounts = new Map((earners.results ?? []).map((r) => [String(r.key), Number(r.earners)]))
  return privateJson(c, {
    rules: rules.map((rule) => ({
      ...rule,
      active: stored.get(rule.key) ? stored.get(rule.key)!.active : rule.activeByDefault,
      earners: earnerCounts.get(rule.key) ?? 0,
      artworkUrl: stored.get(rule.key)?.artworkKey ? `/api/passport/badges/${encodeURIComponent(rule.key)}/artwork` : null,
    })),
  })
})

/** Master Admin: create or edit a badge definition (threshold, active, wording). */
passport.patch('/admin/badges/:key', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden', message: 'Only the master admin can manage badges.' }, 403)
  const key = c.req.param('key')
  const knownBase = DEFAULT_PASSPORT_RULES.find((r) => r.key === key)
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const before = await db.prepare(`SELECT threshold, active, label, detail FROM passport_rules WHERE key = ?`).bind(key).first<Record<string, unknown>>()
  const threshold = body.threshold !== undefined ? Math.round(Number(body.threshold)) : Number(before?.threshold ?? knownBase?.threshold ?? 0)
  if (!knownBase && !before && typeof body.label !== 'string') {
    return c.json({ error: 'bad_request', message: 'Create a new badge with a label, detail and threshold.' }, 400)
  }
  if (!Number.isFinite(threshold) || threshold < 1 || threshold > 100000) return c.json({ error: 'bad_request', message: 'Threshold must be a whole number from 1.' }, 400)
  const label = typeof body.label === 'string' ? body.label.trim().slice(0, 80) || null : (before?.label as string | null) ?? null
  const detail = typeof body.detail === 'string' ? body.detail.trim().slice(0, 300) || null : (before?.detail as string | null) ?? null
  const active = typeof body.active === 'boolean' ? (body.active ? 1 : 0) : (before ? Number(before.active ?? 1) : 1)
  await db.prepare(
    `INSERT INTO passport_rules (key, threshold, active, label, detail, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET threshold = excluded.threshold, active = excluded.active, label = excluded.label, detail = excluded.detail, updated_at = excluded.updated_at`,
  ).bind(key, threshold, active, label, detail, now()).run()
  await recordAudit(db, {
    actor: user, action: 'badge.definition.update', targetType: 'badge', targetId: key, targetLabel: knownBase?.label ?? label ?? key,
    details: { previous: before ?? null, updated: { threshold, active: active === 1, label, detail } },
  })
  return privateJson(c, { ok: true, key, threshold, active: active === 1 })
})

/** Master Admin: upload or replace badge artwork (stored in FILES). */
passport.put('/admin/badges/:key/artwork', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden', message: 'Only the master admin can manage badges.' }, 403)
  if (!c.env.FILES) return c.json({ error: 'storage_unavailable', message: 'Artwork storage is not available in this environment.' }, 503)
  const key = c.req.param('key')
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(key)) return c.json({ error: 'bad_request', message: 'Invalid badge key.' }, 400)
  const form = await c.req.formData().catch(() => null)
  const file = form?.get('artwork')
  if (!(file instanceof File)) return c.json({ error: 'bad_request', message: 'Choose an artwork image file.' }, 400)
  if (file.size > 4 * 1024 * 1024) return c.json({ error: 'bad_request', message: 'Artwork must be 4 MB or smaller.' }, 400)
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'].includes(file.type)) return c.json({ error: 'bad_request', message: 'Artwork must be a PNG, JPEG, WebP or SVG image.' }, 400)
  const objectKey = `badges/${key}/artwork`
  await c.env.FILES.put(objectKey, await file.arrayBuffer(), { httpMetadata: { contentType: file.type } })
  const knownBase = DEFAULT_PASSPORT_RULES.find((r) => r.key === key)
  await db.prepare(
    `INSERT INTO passport_rules (key, threshold, artwork_key, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET artwork_key = excluded.artwork_key, updated_at = excluded.updated_at`,
  ).bind(key, knownBase?.threshold ?? 1, objectKey, now()).run()
  await recordAudit(db, { actor: user, action: 'badge.artwork.update', targetType: 'badge', targetId: key, details: { contentType: file.type, bytes: file.size } })
  return privateJson(c, { ok: true, artworkUrl: `/api/passport/badges/${encodeURIComponent(key)}/artwork` })
})

/** Master Admin: award or revoke one badge manually, with a reason. */
passport.post('/admin/badges/:key/award', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden', message: 'Only the master admin can award badges.' }, 403)
  const key = c.req.param('key')
  const rule = DEFAULT_PASSPORT_RULES.find((r) => r.key === key)
  if (!rule) return c.json({ error: 'not_found', message: 'Unknown badge.' }, 404)
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const memberSub = typeof body.sub === 'string' ? body.sub : ''
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : ''
  const award = body.award !== false
  if (!memberSub || !reason) return c.json({ error: 'bad_request', message: 'Choose a member and give a reason for the audit log.' }, 400)
  const member = await hikerRow(db, memberSub)
  if (!member) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const at = now()
  const before = await db.prepare(`SELECT earned_on, revoked_at FROM passport_achievements WHERE hiker_sub = ? AND key = ?`).bind(memberSub, key).first<{ earned_on: string; revoked_at: number | null }>()
  if (award) {
    const today = new Date().toISOString().slice(0, 10)
    await db.prepare(
      `INSERT INTO passport_achievements (hiker_sub, key, earned_on, created_at, criteria, rule_version, source, awarded_by, award_reason)
       VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, ?)
       ON CONFLICT(hiker_sub, key) DO UPDATE SET revoked_at = NULL, revoke_reason = NULL, source = 'manual', awarded_by = excluded.awarded_by, award_reason = excluded.award_reason`,
    ).bind(memberSub, key, today, at, rule.detail, 'badges-v2', `${user.email ?? user.sub}`, reason).run()
  } else {
    await db.prepare(
      `UPDATE passport_achievements SET revoked_at = ?, revoke_reason = ? WHERE hiker_sub = ? AND key = ?`,
    ).bind(at, reason, memberSub, key).run()
  }
  await recordAudit(db, {
    actor: user, action: award ? 'badge.award.manual' : 'badge.revoke',
    targetType: 'hiker', targetId: memberSub, targetLabel: member.name,
    details: { badgeKey: key, badgeLabel: rule.label, reason, previous: before ?? null, updated: award ? 'awarded' : 'revoked' },
  })
  return privateJson(c, { ok: true, awarded: award })
})

/** Master Admin: who earned a badge, with dates and supporting records. */
passport.get('/admin/badges/:key/earners', async (c) => {
  if (!isMasterAdmin(c.env, c.get('user'))) return c.json({ error: 'forbidden', message: 'Only the master admin can view badge earners.' }, 403)
  const db = c.get('db')
  const key = c.req.param('key')
  const rows = await db.prepare(
    `SELECT a.hiker_sub, h.name, h.membership_number, a.earned_on, a.criteria, a.qualifying_title, a.qualifying_date, a.source, a.awarded_by, a.award_reason, a.revoked_at, a.created_at
     FROM passport_achievements a JOIN hikers h ON h.sub = a.hiker_sub
     WHERE a.key = ? ORDER BY a.earned_on DESC LIMIT 500`,
  ).bind(key).all<Record<string, unknown>>()
  return privateJson(c, {
    earners: (rows.results ?? []).map((r) => ({
      sub: String(r.hiker_sub), name: String(r.name), membershipNumber: (r.membership_number as string | null) ?? null,
      earnedOn: String(r.earned_on), criteria: (r.criteria as string | null) ?? null,
      qualifyingTitle: (r.qualifying_title as string | null) ?? null, qualifyingDate: (r.qualifying_date as string | null) ?? null,
      source: String(r.source ?? 'automatic'), awardedBy: (r.awarded_by as string | null) ?? null,
      awardReason: (r.award_reason as string | null) ?? null, revoked: Number(r.revoked_at ?? 0) > 0,
    })),
  })
})

/** Master Admin: rebuild one member's badges after a correction. */
passport.post('/admin/badges/recompute/:sub', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isMasterAdmin(c.env, user)) return c.json({ error: 'forbidden', message: 'Only the master admin can recalculate badges.' }, 403)
  const sub = c.req.param('sub')
  const member = await hikerRow(db, sub)
  if (!member) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const data = await loadPassport(db, sub)
  await recordAudit(db, {
    actor: user, action: 'badge.recompute', targetType: 'hiker', targetId: sub, targetLabel: member.name,
    details: { hikes: data.stats.hikes, badges: data.badges.map((b) => b.key) },
  })
  return privateJson(c, { ok: true, badgesEarned: data.badges.length, stats: data.stats })
})

/**
 * The public share view. It answers only while the member keeps sharing on,
 * and it returns the same 404 whatever token was tried, so a guessed link
 * reveals nothing. Contact, medical, parent and date-of-birth data never
 * appear here.
 */
export async function publicPassportShare(c: import('hono').Context<AppContext>) {
  const db = c.get('db')
  const token = c.req.param('token')
  const share = token
    ? await db
        .prepare(`SELECT hiker_sub, show_photo, show_membership_number, show_history FROM passport_shares WHERE token = ?`)
        .bind(token)
        .first<Record<string, unknown>>()
    : null
  if (!share) return c.json({ error: 'not_found', message: 'This passport link is not active.' }, 404)
  const row = await hikerRow(db, String(share.hiker_sub))
  if (!row) return c.json({ error: 'not_found', message: 'This passport link is not active.' }, 404)
  const data = await loadPassport(db, row.sub)
  c.header('Cache-Control', 'no-store')
  const capped = publicPassportStats(data.stats)
  return c.json({
    passport: publicPassport({
      name: row.name,
      picture: row.picture,
      membershipNumber: row.membership_number,
      joinedAt: Number(row.registered_at ?? row.created_at),
      data: { ...data, stats: capped },
      showPhoto: Number(share.show_photo) === 1,
      showMembershipNumber: Number(share.show_membership_number) === 1,
      showHistory: Number(share.show_history) === 1,
    }),
  })
}
