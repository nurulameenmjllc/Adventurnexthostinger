import { Hono } from 'hono'

import { isAdminUser, isMasterAdmin } from '../admin'
import { privateJson } from '../auth'
import { recordAudit } from '../audit'
import { now } from '../db'
import type { AppContext } from '../env'
import { readImageUpload } from '../image-metadata'
import { DEFAULT_PASSPORT_RULES, loadPassport, loadRuleStates, publicPassport } from '../passport'
import { isJuniorForDisplay, isUnder18 } from '../../shared/junior'

export const passport = new Hono<AppContext>()

interface HikerRow {
  sub: string
  name: string
  picture: string | null
  avatar_key: string | null
  membership_number: string | null
  created_at: number
  registered_at: number | null
  date_of_birth: string | null
  junior_status: string | null
}

const HIKER_SELECT = `SELECT sub, name, picture, avatar_key, membership_number, created_at, registered_at, date_of_birth, junior_status FROM hikers WHERE sub = ?`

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

async function sendPassport(c: import('hono').Context<AppContext>, sub: string, blankIssues: boolean) {
  const db = c.get('db')
  const row = await hikerRow(db, sub)
  if (!row) return c.json({ error: 'not_found', message: 'Member not found.' }, 404)
  const [data, share] = await Promise.all([loadPassport(db, sub), shareSettings(db, sub)])
  return privateJson(c, { identity: identity(row), ...data, share, ...(blankIssues ? { issues: [] } : {}) })
}

/** The signed-in member's own passport. */
passport.get('/', (c) => sendPassport(c, c.get('user').sub, false))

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
passport.get('/:sub', (c) => {
  const user = c.get('user')
  const sub = c.req.param('sub')
  const admin = isAdminUser(c.env, user)
  if (!admin && user.sub !== sub) {
    return c.json({ error: 'forbidden', message: 'You can only open your own passport.' }, 403)
  }
  return sendPassport(c, sub, !admin)
})


/** The badge notification switch for the signed-in member. */
passport.patch('/badges/prefs', async (c) => {
  const db = c.get('db')
  const sub = c.get('user').sub
  const body = (await c.req.json<Record<string, unknown>>().catch(() => ({}))) as Record<string, unknown>
  const existing = await db.prepare(`SELECT notify_badges FROM passport_badge_prefs WHERE hiker_sub = ?`).bind(sub).first<{ notify_badges: number }>()
  const notify = typeof body.notifyBadges === 'boolean' ? (body.notifyBadges ? 1 : 0) : (existing?.notify_badges ?? 1)
  const at = now()
  await db.prepare(
    `INSERT INTO passport_badge_prefs (hiker_sub, notify_badges, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(hiker_sub) DO UPDATE SET notify_badges = excluded.notify_badges, updated_at = excluded.updated_at`,
  ).bind(sub, notify, at).run()
  if (notify === 1) {
    // Turning notifications back on must not replay every old award: mark any
    // still-unnotified award as seen silently.
    await db.prepare(`UPDATE passport_achievements SET notified_at = ? WHERE hiker_sub = ? AND notified_at IS NULL AND revoked_at IS NULL`).bind(at, sub).run()
  }
  return privateJson(c, { notifyBadges: notify === 1 })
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
  // A Junior Hiker (under 18) cannot publish a celebration alone: member consent
  // is not enough. Parent/guardian permission is required through the junior
  // consent flow before anything about the junior is published. Badge earning
  // itself is unchanged: the badge is still awarded, only this public post stops.
  const juniorRow = await db.prepare(`SELECT date_of_birth FROM hikers WHERE sub = ?`).bind(sub).first<{ date_of_birth: string | null }>().catch(() => null)
  if (juniorRow && isUnder18(juniorRow.date_of_birth)) {
    return c.json({ error: 'parent_permission_required', message: 'A parent or legal guardian must give permission before a Junior Hiker celebration can be published.' }, 403)
  }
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

const BUNDLED_BADGE_ARTWORK = new Set(['nature-guardian', 'trail-protector', 'wadi-guardian', 'mountain-caretaker', 'eco-explorer', 'env-champion'])

passport.get('/badges/:key/artwork', async (c) => {
  const db = c.get('db')
  const key = c.req.param('key')
  if (!DEFAULT_PASSPORT_RULES.some((r) => r.key === key)) return c.json({ error: 'not_found' }, 404)
  const row = await db.prepare(`SELECT artwork_key, active FROM passport_rules WHERE key = ?`).bind(key).first<{ artwork_key: string | null; active: number }>()
  if (!row?.artwork_key || !c.env.FILES) {
    if (BUNDLED_BADGE_ARTWORK.has(key)) return c.redirect(`/badges/${key}.svg`, 302)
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
  const { rules, stored } = await loadRuleStates(db)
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
  const body = await readImageUpload(file)
  await c.env.FILES.put(objectKey, body, { httpMetadata: { contentType: file.type } })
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
  // Junior Hikers earn no RAMBLER badge, by hand or by rule. Revoking an old
  // award is still allowed.
  if (award && rule.category === 'rambler' && isJuniorForDisplay(member.date_of_birth, member.junior_status)) {
    return c.json({ error: 'junior_rambler_badge_not_allowed', message: 'Junior Hikers do not earn RAMBLER badges.' }, 400)
  }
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
  // An under-18 member's RAMBLER record never reaches the public share link,
  // even with sharing on. The private Passport and the organiser audit
  // list still keep it. RAMBLER badges are already never earned by juniors.
  const hideRamblerPublic = isJuniorForDisplay(row.date_of_birth, row.junior_status)
  return c.json({
    passport: publicPassport({
      name: row.name,
      picture: row.picture,
      membershipNumber: row.membership_number,
      joinedAt: Number(row.registered_at ?? row.created_at),
      data,
      showPhoto: Number(share.show_photo) === 1,
      showMembershipNumber: Number(share.show_membership_number) === 1,
      showHistory: Number(share.show_history) === 1,
      hideRambler: hideRamblerPublic,
    }),
  })
}
