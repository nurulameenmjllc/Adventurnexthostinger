import { Hono, type Context } from 'hono'

import { isAdminUser } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { badgesFor } from '../badges'
import { hikerStats, id, now } from '../db'
import type { AppContext } from '../env'
import { hallCounts, isJuniorMember, syncAllHall } from '../hall'
import { isJuniorForDisplay } from '../../shared/junior'
import { createNotification } from '../notifications-helper'
import {
  DEFAULT_HIKE_MILESTONES,
  HALL_CATEGORY_HINTS,
  HALL_CATEGORY_LABELS,
  hallReference,
  type HallAward,
  type HallBoard,
  type HallCategoryKey,
  type HallMilestone,
  type HallNomination,
  type HallRambleEntry,
  type HallTimelineEntry,
} from '../../shared/hall-of-fame'

/**
 * HALL OF FAME routes.
 *
 * The public wall shows only verified, published awards. A Junior Hiker is
 * never listed in public. Every award is linked to the existing member record;
 * no attendance, badge or RAMBLER row is copied.
 */
export const hallRoutes = new Hono<AppContext>()

interface AwardRow {
  id: string
  member_sub: string
  category: string
  award_key: string
  title: string
  achieved_at: number
  verified_at: number | null
  status: string
  story: string | null
  reference: string
  note: string | null
  hike_count: number | null
  name: string
  membership_number: string | null
  picture: string | null
  hue: number
  date_of_birth: string | null
}

const awardSelect = `SELECT r.*, h.name, h.membership_number, h.picture, h.hue, h.date_of_birth
  FROM hall_recognitions r JOIN hikers h ON h.sub = r.member_sub`

function toAward(row: AwardRow): HallAward {
  return {
    id: row.id,
    memberSub: row.member_sub,
    memberName: row.name,
    membershipNumber: row.membership_number,
    picture: row.picture,
    hue: Number(row.hue ?? 140),
    category: row.category as HallCategoryKey,
    awardKey: row.award_key,
    title: row.title,
    achievedAt: Number(row.achieved_at),
    verifiedAt: row.verified_at == null ? null : Number(row.verified_at),
    status: row.status as HallAward['status'],
    story: row.story,
    reference: row.reference,
    note: row.note,
    hikeCount: row.hike_count == null ? null : Number(row.hike_count),
    isJunior: isJunior(row.date_of_birth),
  }
}

function isJunior(dateOfBirth: string | null | undefined): boolean {
  if (!dateOfBirth) return false
  const born = new Date(dateOfBirth)
  if (Number.isNaN(born.getTime())) return false
  const nowDate = new Date()
  let age = nowDate.getFullYear() - born.getFullYear()
  const month = nowDate.getMonth() - born.getMonth()
  if (month < 0 || (month === 0 && nowDate.getDate() < born.getDate())) age -= 1
  return age < 18
}

async function categories(db: D1Database): Promise<HallBoard['categories']> {
  const rows =
    (
      await db.prepare(`SELECT key, label, sort, active FROM hall_categories ORDER BY sort ASC`).all<Record<string, unknown>>()
    ).results ?? []
  return rows.map((row) => {
    const key = String(row.key) as HallCategoryKey
    return {
      key,
      label: String(row.label || HALL_CATEGORY_LABELS[key] || key),
      hint: HALL_CATEGORY_HINTS[key] ?? '',
      active: Number(row.active ?? 1) === 1,
      sort: Number(row.sort ?? 0),
    }
  })
}

async function milestones(db: D1Database): Promise<HallMilestone[]> {
  const rows =
    (
      await db
        .prepare(`SELECT key, category, label, threshold, sort, active FROM hall_milestones ORDER BY sort ASC`)
        .all<Record<string, unknown>>()
    ).results ?? []
  return rows.map((row) => ({
    key: String(row.key),
    category: String(row.category) as HallCategoryKey,
    label: String(row.label),
    threshold: Number(row.threshold),
    active: Number(row.active ?? 1) === 1,
    sort: Number(row.sort ?? 0),
  }))
}

/** The next unearned hike step for a count, from the active ladder. */
function nextStep(ladder: HallMilestone[], count: number) {
  const step = ladder.filter((entry) => entry.category === 'hikes' && entry.active).sort((a, b) => a.threshold - b.threshold).find((entry) => entry.threshold > count)
  return step ? { label: step.label, threshold: step.threshold } : null
}

async function ramblerList(db: D1Database): Promise<HallRambleEntry[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT f.hiker_sub, h.name, h.membership_number, h.picture, h.hue, h.date_of_birth, h.junior_status,
                  e.year, COUNT(*) AS n
           FROM rambler_finishers f
           JOIN rambler_editions e ON e.id = f.edition_id
           JOIN hikers h ON h.sub = f.hiker_sub
           WHERE f.revoked_at IS NULL
           GROUP BY f.hiker_sub, e.year
           ORDER BY f.hiker_sub ASC, e.year DESC`,
        )
        .all<Record<string, unknown>>()
    ).results ?? []
  const people = new Map<string, HallRambleEntry>()
  for (const row of rows) {
    if (isJuniorForDisplay((row.date_of_birth as string | null) ?? null, (row.junior_status as string | null) ?? null)) continue
    const sub = String(row.hiker_sub)
    const entry = people.get(sub) ?? {
      memberSub: sub,
      memberName: String(row.name),
      membershipNumber: (row.membership_number as string | null) ?? null,
      picture: (row.picture as string | null) ?? null,
      hue: Number(row.hue ?? 140),
      editions: 0,
      years: [],
      latestYear: 0,
    }
    entry.editions += 1
    entry.years.push(Number(row.year))
    entry.latestYear = Math.max(entry.latestYear, Number(row.year))
    people.set(sub, entry)
  }
  return [...people.values()].sort((a, b) => b.editions - a.editions || b.latestYear - a.latestYear)
}

async function boardFor(db: D1Database, viewer: string | null, canManage: boolean): Promise<HallBoard> {
  const [categoryRows, milestoneRows, ladderHikes] = await Promise.all([categories(db), milestones(db), hikerStatsLadder(db)])
  const published =
    (
      await db
        .prepare(`${awardSelect} WHERE r.status = 'published' ORDER BY r.achieved_at DESC LIMIT 400`)
        .all<AwardRow>()
    ).results ?? []
  const awards = published.map(toAward).filter((award) => !award.isJunior)

  const mine =
    viewer == null
      ? []
      : (
          (
            await db
              .prepare(`${awardSelect} WHERE r.member_sub = ? ORDER BY r.achieved_at DESC`)
              .bind(viewer)
              .all<AwardRow>()
          ).results ?? []
        ).map(toAward)

  const rambler = await ramblerList(db)
  const timeline: HallTimelineEntry[] = awards.slice(0, 40).map((award) => ({
    id: award.id,
    memberSub: award.memberSub,
    memberName: award.memberName,
    category: award.category,
    title: award.title,
    achievedAt: award.achievedAt,
    year: new Date(award.achievedAt).getUTCFullYear(),
  }))
  const years = [...new Set(awards.map((award) => new Date(award.achievedAt).getUTCFullYear()))].sort((a, b) => b - a)

  return {
    categories: categoryRows,
    milestones: milestoneRows,
    awards,
    timeline,
    rambler,
    hikers: ladderHikes.map((entry) => ({
      sub: entry.sub,
      name: entry.name,
      hikeCount: entry.hikes,
      firstHikeAt: entry.firstHikeAt,
      nextMilestone: nextStep(milestoneRows, entry.hikes),
    })),
    stats: {
      members: ladderHikes.length,
      awards: awards.length,
      centuryHikers: ladderHikes.filter((entry) => entry.hikes >= 100).length,
      leaders: milestoneRows.filter((entry) => entry.category === 'leaders' && entry.active).length,
      ramblerFinishers: rambler.length,
    },
    myAwards: mine,
    canManage,
    years,
  }
}

/** Verified attendance per member, in one grouped read. */
async function hikerStatsLadder(db: D1Database): Promise<{ sub: string; name: string; hikes: number; firstHikeAt: number | null }[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT s.hiker_sub AS sub, h.name, h.date_of_birth, COUNT(DISTINCT tr.id) AS hikes, MIN(tr.meet_at) AS first_hike
           FROM trip_attendance_status s
           JOIN trips tr ON tr.id = s.trip_id
           JOIN hikers h ON h.sub = s.hiker_sub
           WHERE s.status IN ('present', 'late') AND tr.status != 'cancelled'
           GROUP BY s.hiker_sub
           ORDER BY hikes DESC, h.name ASC
           LIMIT 500`,
        )
        .all<{ sub: string; name: string; date_of_birth: string | null; hikes: number; first_hike: number }>()
    ).results ?? []
  return rows
    .filter((row) => !isJunior(row.date_of_birth))
    .map((row) => ({ sub: String(row.sub), name: String(row.name), hikes: Number(row.hikes), firstHikeAt: row.first_hike == null ? null : Number(row.first_hike) }))
}

hallRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const board = await boardFor(db, user?.sub ?? null, isAdminUser(c.env, user))
  return privateJson(c, board)
})

/** The homepage card: the latest published award and the Century Hiker count. */
hallRoutes.get('/home', async (c) => {
  const db = c.get('db')
  const latest =
    (await db.prepare(`${awardSelect} WHERE r.status = 'published' ORDER BY r.created_at DESC LIMIT 1`).first<AwardRow>()) ?? null
  const century = await db
    .prepare(
      `SELECT COUNT(*) AS n FROM (
         SELECT s.hiker_sub FROM trip_attendance_status s JOIN trips tr ON tr.id = s.trip_id
         WHERE s.status IN ('present', 'late') AND tr.status != 'cancelled'
         GROUP BY s.hiker_sub HAVING COUNT(DISTINCT tr.id) >= 100
       )`,
    )
    .first<{ n: number }>()
  return privateJson(c, {
    card: latest && !isJunior(latest.date_of_birth) ? toAward(latest) : null,
    centuryHikers: Number(century?.n ?? 0),
  })
})

hallRoutes.get('/members/:sub', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const sub = c.req.param('sub')
  const admin = isAdminUser(c.env, user)
  const self = user?.sub === sub
  const hiker = await db
    .prepare(`SELECT sub, name, membership_number, picture, hue, date_of_birth, created_at FROM hikers WHERE sub = ?`)
    .bind(sub)
    .first<Record<string, unknown>>()
  if (!hiker) return c.json({ error: 'Not found.' }, 404)
  const junior = isJunior((hiker.date_of_birth as string | null) ?? null)
  if (junior && !self && !admin) return c.json({ error: 'forbidden', message: 'This profile is private.' }, 403)

  const counts = await hallCounts(db, sub, false)
  const stats = await hikerStats(db, sub)
  const trailsCreated = await db.prepare(`SELECT COUNT(*) AS n FROM trails WHERE created_by = ?`).bind(sub).first<{ n: number }>()
  const awards = (
    (
      await db
        .prepare(`${awardSelect} WHERE r.member_sub = ? AND (r.status = 'published' OR ? = 1) ORDER BY r.achieved_at DESC`)
        .bind(sub, self || admin ? 1 : 0)
        .all<AwardRow>()
    ).results ?? []
  ).map(toAward)

  return privateJson(c, {
    sub,
    name: String(hiker.name),
    membershipNumber: (hiker.membership_number as string | null) ?? null,
    picture: (hiker.picture as string | null) ?? null,
    hue: Number(hiker.hue ?? 140),
    joinedAt: hiker.created_at == null ? null : Number(hiker.created_at),
    verifiedHikes: counts.hikes,
    firstHikeAt: counts.firstHikeAt,
    distinctTrails: counts.trails,
    ledHikes: counts.ledHikes,
    ramblerEditions: (junior || (!self && !admin)) ? 0 : counts.ramblerEditions,
    badges: badgesFor(stats, Number(trailsCreated?.n ?? 0)).map((badge) => ({
      key: badge.key,
      label: badge.label,
      description: badge.detail,
      earnedAt: null,
    })),
    awards,
  })
})

/** A member publishes or hides their own award, and may add a short story. */
hallRoutes.post('/recognitions/:awardId/publish', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const award = await db
    .prepare(`SELECT id, member_sub, achieved_at, category, status FROM hall_recognitions WHERE id = ?`)
    .bind(c.req.param('awardId'))
    .first<{ id: string; member_sub: string; achieved_at: number; category: string; status: string }>()
  if (!award) return c.json({ error: 'Not found.' }, 404)
  if (award.member_sub !== user.sub && !isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const publish = body.publish !== false
  const story = typeof body.story === 'string' ? body.story.trim().slice(0, 600) || null : undefined
  if (publish && award.member_sub === user.sub && (await isJuniorMember(db, user.sub))) {
    return c.json({ error: 'junior_private', message: 'A Junior Hiker needs a parent or guardian to publish a Hall of Fame award.' }, 403)
  }
  await db
    .prepare(
      `UPDATE hall_recognitions SET status = ?, story = COALESCE(?, story), updated_at = ? WHERE id = ?`,
    )
    .bind(publish ? 'published' : 'hidden', story ?? null, now(), award.id)
    .run()
  await db
    .prepare(`INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, 'recognition', ?, ?, ?)`)
    .bind(id(), user.sub, publish ? 'published' : 'hidden', award.id, null, now())
    .run()
  return privateJson(c, { ok: true, status: publish ? 'published' : 'hidden' })
})

/* -------------------------------------------------------------------------- */
/* Nominations                                                                 */
/* -------------------------------------------------------------------------- */

const NOMINATION_CATEGORIES: HallCategoryKey[] = ['volunteers', 'leaders', 'explorers', 'community']

hallRoutes.post('/nominations', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const nomineeSub = typeof body.nomineeSub === 'string' ? body.nomineeSub.trim() : ''
  const category = String(body.category ?? '') as HallCategoryKey
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : ''
  const evidence = typeof body.evidence === 'string' ? body.evidence.trim().slice(0, 1000) || null : null
  if (!nomineeSub || nomineeSub === user.sub) return c.json({ error: 'Choose another member.' }, 400)
  if (!NOMINATION_CATEGORIES.includes(category)) return c.json({ error: 'Choose a category for the nomination.' }, 400)
  if (reason.length < 10) return c.json({ error: 'Write the reason for the nomination.' }, 400)
  const nominee = await db.prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(nomineeSub).first<{ sub: string }>()
  if (!nominee) return c.json({ error: 'That member was not found.' }, 404)
  const existing = await db
    .prepare(`SELECT id FROM hall_nominations WHERE nominee_sub = ? AND nominated_by = ? AND status = 'pending'`)
    .bind(nomineeSub, user.sub)
    .first<{ id: string }>()
  if (existing) return c.json({ error: 'You already have a nomination waiting for this member.' }, 409)
  const nominationId = id()
  await db
    .prepare(
      `INSERT INTO hall_nominations (id, nominee_sub, nominated_by, category, reason, evidence, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    )
    .bind(nominationId, nomineeSub, user.sub, category, reason, evidence, now(), now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'hall.nomination_created',
    targetType: 'member',
    targetId: nomineeSub,
    targetLabel: nomineeSub,
    details: { category },
  })
  return privateJson(c, { ok: true, id: nominationId }, 201)
})

/* -------------------------------------------------------------------------- */
/* Administration                                                              */
/* -------------------------------------------------------------------------- */

function requireAdmin(c: Context<AppContext>): boolean {
  return isAdminUser(c.env, c.get('user'))
}

hallRoutes.get('/admin', async (c) => {
  const db = c.get('db')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden', message: 'Only an administrator can manage the Hall of Fame.' }, 403)
  const awards = (
    (await db.prepare(`${awardSelect} ORDER BY r.achieved_at DESC LIMIT 500`).all<AwardRow>()).results ?? []
  ).map(toAward)
  const nominations =
    (
      await db
        .prepare(
          `SELECT n.*, hn.name AS nominee_name, ho.name AS nominator_name
           FROM hall_nominations n
           LEFT JOIN hikers hn ON hn.sub = n.nominee_sub
           LEFT JOIN hikers ho ON ho.sub = n.nominated_by
           ORDER BY CASE n.status WHEN 'pending' THEN 0 ELSE 1 END, n.created_at DESC LIMIT 200`,
        )
        .all<Record<string, unknown>>()
    ).results ?? []
  return privateJson(c, {
    awards,
    nominations: nominations.map((row) => ({
      id: String(row.id),
      nomineeSub: String(row.nominee_sub),
      nomineeName: String(row.nominee_name ?? 'Member'),
      nominatedBy: String(row.nominated_by),
      nominatorName: String(row.nominator_name ?? 'A member'),
      category: String(row.category) as HallCategoryKey,
      reason: String(row.reason),
      evidence: (row.evidence as string | null) ?? null,
      status: String(row.status) as HallNomination['status'],
      reviewNote: (row.review_note as string | null) ?? null,
      reviewedAt: row.reviewed_at == null ? null : Number(row.reviewed_at),
      createdAt: Number(row.created_at),
    })),
    categories: await categories(db),
    milestones: await milestones(db),
    events: (
      (
        await db.prepare(`SELECT * FROM hall_events ORDER BY created_at DESC LIMIT 60`).all<Record<string, unknown>>()
      ).results ?? []
    ).map((row) => ({
      id: String(row.id),
      actorSub: String(row.actor_sub),
      action: String(row.action),
      targetId: String(row.target_id),
      detail: (row.detail as string | null) ?? null,
      createdAt: Number(row.created_at),
    })),
  })
})

hallRoutes.post('/admin/recalculate', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const result = await syncAllHall(db, user!.sub)
  await recordAudit(db, {
    actor: user,
    action: 'hall.recalculated',
    targetType: 'hall',
    targetId: 'all',
    targetLabel: 'Hall of Fame',
    details: result,
  })
  return privateJson(c, result)
})

/** A verified special award. Only an administrator records one. */
hallRoutes.post('/admin/recognitions', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const memberSub = typeof body.memberSub === 'string' ? body.memberSub.trim() : ''
  const category = String(body.category ?? '') as HallCategoryKey
  const title = typeof body.title === 'string' ? body.title.trim().slice(0, 120) : ''
  const achievedAt = Number(body.achievedAt) > 0 ? Number(body.achievedAt) : now()
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null
  const publish = body.publish === true
  if (!memberSub || !title) return c.json({ error: 'Choose a member and a title.' }, 400)
  if (!['volunteers', 'leaders', 'explorers', 'community', 'annual', 'hikes', 'environment'].includes(category)) {
    return c.json({ error: 'Choose a category.' }, 400)
  }
  const member = await db.prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(memberSub).first<{ sub: string }>()
  if (!member) return c.json({ error: 'That member was not found.' }, 404)
  const junior = await isJuniorMember(db, memberSub)
  const year = new Date(achievedAt).getUTCFullYear()
  const awardKey = typeof body.awardKey === 'string' && body.awardKey.trim() ? body.awardKey.trim().slice(0, 60) : `manual-${category}-${year}-${title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
  const existing = await db
    .prepare(`SELECT id FROM hall_recognitions WHERE member_sub = ? AND category = ? AND award_key = ?`)
    .bind(memberSub, category, awardKey)
    .first<{ id: string }>()
  if (existing) return c.json({ error: 'duplicate', message: 'This award already exists for that member.' }, 409)
  const awardId = id()
  const reference = hallReference(category, year, `${memberSub}-${awardKey}`)
  await db
    .prepare(
      `INSERT INTO hall_recognitions (id, member_sub, category, award_key, title, achieved_at, verified_by, verified_at,
         status, reference, note, hike_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
    )
    .bind(awardId, memberSub, category, awardKey, title, achievedAt, user!.sub, now(), publish && !junior ? 'published' : 'hidden', reference, note, now(), now())
    .run()
  await db
    .prepare(`INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at) VALUES (?, ?, 'recorded', 'recognition', ?, ?, ?)`)
    .bind(id(), user!.sub, awardId, `${title} (${category})`, now())
    .run()
  await createNotification(db, {
    recipientSub: memberSub,
    recipientRole: 'member',
    type: 'hall_award',
    title: `Hall of Fame: ${title}`,
    body: publish ? 'Your award is now in the Hall of Fame.' : 'An award was recorded for you. You can publish it when you are ready.',
    link: '/hall-of-fame',
  }).catch(() => undefined)
  await recordAudit(db, {
    actor: user,
    action: 'hall.recognition_recorded',
    targetType: 'member',
    targetId: memberSub,
    targetLabel: title,
    details: { category, awardKey, publish },
  })
  return privateJson(c, { ok: true, id: awardId }, 201)
})

hallRoutes.patch('/admin/recognitions/:awardId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const awardId = c.req.param('awardId')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const current = await db.prepare(`SELECT id, member_sub, title FROM hall_recognitions WHERE id = ?`).bind(awardId).first<{ id: string; member_sub: string; title: string }>()
  if (!current) return c.json({ error: 'Not found.' }, 404)
  const status = ['published', 'hidden', 'revoked'].includes(String(body.status)) ? String(body.status) : null
  const story = typeof body.story === 'string' ? body.story.trim().slice(0, 600) || null : null
  const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : null
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) || null : null
  if (status === 'revoked' && !reason) return c.json({ error: 'Give a reason for revoking an award.' }, 400)
  if (status === 'published' && (await isJuniorMember(db, current.member_sub))) {
    return c.json({ error: 'junior_private', message: 'A Junior Hiker award stays private.' }, 409)
  }
  await db
    .prepare(`UPDATE hall_recognitions SET status = COALESCE(?, status), story = COALESCE(?, story), title = COALESCE(?, title), note = COALESCE(?, note), updated_at = ? WHERE id = ?`)
    .bind(status, story, title, reason, now(), awardId)
    .run()
  await db
    .prepare(`INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, 'recognition', ?, ?, ?)`)
    .bind(id(), user!.sub, status === 'revoked' ? 'revoked' : status === 'published' ? 'published' : 'updated', awardId, reason ?? title ?? story, now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'hall.recognition_updated',
    targetType: 'member',
    targetId: current.member_sub,
    targetLabel: current.title,
    details: { status, reason },
  })
  return privateJson(c, { ok: true })
})

hallRoutes.post('/admin/nominations/:nominationId', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const decision = String(body.decision ?? '')
  if (!['approve', 'reject', 'more_info'].includes(decision)) return c.json({ error: 'Choose approve, reject or request more information.' }, 400)
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 500) || null : null
  if (decision !== 'approve' && !note) return c.json({ error: 'Give a short note for this decision.' }, 400)
  const nomination = await db
    .prepare(`SELECT * FROM hall_nominations WHERE id = ?`)
    .bind(c.req.param('nominationId'))
    .first<Record<string, unknown>>()
  if (!nomination) return c.json({ error: 'Not found.' }, 404)
  if (String(nomination.status) !== 'pending' && String(nomination.status) !== 'more_info') {
    return c.json({ error: 'already_reviewed', message: 'This nomination was already reviewed.' }, 409)
  }
  const status = decision === 'approve' ? 'approved' : decision === 'reject' ? 'rejected' : 'more_info'
  await db
    .prepare(`UPDATE hall_nominations SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?, updated_at = ? WHERE id = ?`)
    .bind(status, user!.sub, now(), note, now(), nomination.id)
    .run()

  let awardId: string | null = null
  if (decision === 'approve') {
    const nomineeSub = String(nomination.nominee_sub)
    const category = String(nomination.category) as HallCategoryKey
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : `${HALL_CATEGORY_LABELS[category]} recognition`
    const awardKey = `nomination-${String(nomination.id).slice(0, 8)}`
    const junior = await isJuniorMember(db, nomineeSub)
    awardId = id()
    await db
      .prepare(
        `INSERT OR IGNORE INTO hall_recognitions (id, member_sub, category, award_key, title, achieved_at, verified_by, verified_at,
           status, reference, note, hike_count, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'hidden', ?, ?, NULL, ?, ?)`,
      )
      .bind(awardId, nomineeSub, category, awardKey, title, now(), user!.sub, now(), hallReference(category, new Date().getUTCFullYear(), `${nomineeSub}-${awardKey}`), note, now(), now())
      .run()
    if (junior) awardId = null
    await createNotification(db, {
      recipientSub: nomineeSub,
      recipientRole: 'member',
      type: 'hall_award',
      title: `Hall of Fame: ${title}`,
      body: 'The community recognised you. Publish it in the Hall of Fame when you are ready.',
      link: '/hall-of-fame',
    }).catch(() => undefined)
  }
  await db
    .prepare(`INSERT INTO hall_events (id, actor_sub, action, target_type, target_id, detail, created_at) VALUES (?, ?, ?, 'nomination', ?, ?, ?)`)
    .bind(id(), user!.sub, status, nomination.id, note, now())
    .run()
  await recordAudit(db, {
    actor: user,
    action: `hall.nomination_${status}`,
    targetType: 'member',
    targetId: String(nomination.nominee_sub),
    targetLabel: String(nomination.category),
    details: { note },
  })
  return privateJson(c, { ok: true, status, awardId })
})

hallRoutes.patch('/admin/milestones/:key', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const current = await db.prepare(`SELECT * FROM hall_milestones WHERE key = ?`).bind(c.req.param('key')).first<Record<string, unknown>>()
  if (!current) return c.json({ error: 'Not found.' }, 404)
  const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : String(current.label)
  const threshold = Math.floor(Number(body.threshold ?? current.threshold))
  const active = body.active === undefined ? Number(current.active) : body.active === false ? 0 : 1
  if (!Number.isFinite(threshold) || threshold < 1) return c.json({ error: 'The threshold must be at least 1.' }, 400)
  await db
    .prepare(`UPDATE hall_milestones SET label = ?, threshold = ?, active = ?, updated_by = ?, updated_at = ? WHERE key = ?`)
    .bind(label, threshold, active, user!.sub, now(), String(current.key))
    .run()
  await recordAudit(db, {
    actor: user,
    action: 'hall.milestone_updated',
    targetType: 'hall',
    targetId: String(current.key),
    targetLabel: label,
    details: { threshold, active },
  })
  return privateJson(c, { ok: true })
})

hallRoutes.patch('/admin/categories/:key', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!requireAdmin(c)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const current = await db.prepare(`SELECT * FROM hall_categories WHERE key = ?`).bind(c.req.param('key')).first<Record<string, unknown>>()
  if (!current) return c.json({ error: 'Not found.' }, 404)
  const label = typeof body.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 80) : String(current.label)
  const active = body.active === undefined ? Number(current.active) : body.active === false ? 0 : 1
  await db.prepare(`UPDATE hall_categories SET label = ?, active = ? WHERE key = ?`).bind(label, active, String(current.key)).run()
  await recordAudit(db, {
    actor: user,
    action: 'hall.category_updated',
    targetType: 'hall',
    targetId: String(current.key),
    targetLabel: label,
    details: { active },
  })
  return privateJson(c, { ok: true })
})

/** The ladder steps and default thresholds, so the admin form can reset them. */
hallRoutes.get('/defaults', async (c) => {
  return privateJson(c, { milestones: DEFAULT_HIKE_MILESTONES })
})
