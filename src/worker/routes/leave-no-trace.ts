import { Hono, type Context } from 'hono'

import { isAdminUser, isMasterAdmin } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { id, now } from '../db'
import type { AppContext } from '../env'
import { canCloseHike, leaderRoleFor } from '../leader'
import { ensureEnvironmentRow, envImpactToCsv, loadActivities, loadActivity, loadImpact, loadImpactExportRows, myContributions, verifyContribution } from '../leave-no-trace'
import { notifyAllAdmins } from '../notifications-helper'
import { isUnder18 } from '../../shared/junior'
import { ENV_KIND_KEYS, LEAVE_NO_TRACE_PRINCIPLES, type EnvActivity, type EnvArticle, type EnvBoard, type EnvCampaign } from '../../shared/leave-no-trace'

export const envRoutes = new Hono<AppContext>()

const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) || null : null)
const num = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

async function boardFor(db: D1Database, user: { sub: string } | null, canManage: boolean, isMaster: boolean): Promise<EnvBoard> {
  const [activities, impact, mine] = await Promise.all([
    loadActivities(db),
    loadImpact(db),
    user ? myContributions(db, user.sub) : Promise.resolve([]),
  ])
  const campaigns = await loadCampaigns(db, user?.sub ?? null)
  const articles = await loadArticles(db)
  const cleanups = mine.filter((c) => c.kind === 'cleanup_hike' || c.kind === 'trail_cleanup').length
  const wadi = mine.filter((c) => c.kind === 'wadi_cleanup').length
  const mountain = mine.filter((c) => ['cleanup_hike', 'trail_cleanup', 'conservation', 'volunteering', 'campaign'].includes(c.kind)).length
  const awareness = mine.filter((c) => ['awareness', 'education', 'wildlife'].includes(c.kind)).length
  return {
    activities,
    campaigns,
    articles,
    impact,
    myContributions: mine,
    myCounts: { total: mine.length, cleanups, wadi, mountain, awareness },
    canManage,
    isMaster,
  }
}

async function loadCampaigns(db: D1Database, sub: string | null): Promise<EnvCampaign[]> {
  const rows =
    (
      await db
        .prepare(
          `SELECT c.*,
                  (SELECT COUNT(*) FROM env_campaign_joins j WHERE j.campaign_id = c.id) AS joined_count,
                  (SELECT COUNT(*) FROM env_campaign_joins j WHERE j.campaign_id = c.id AND j.verified = 1) AS verified_count
           FROM env_campaigns c ORDER BY c.starts_at DESC LIMIT 40`,
        )
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }))
    ).results ?? []
  const mine = new Map<string, { joined: boolean; verified: boolean }>()
  if (sub) {
    const joins =
      (
        await db
          .prepare(`SELECT campaign_id, verified FROM env_campaign_joins WHERE hiker_sub = ?`)
          .bind(sub)
          .all<{ campaign_id: string; verified: number }>()
          .catch(() => ({ results: [] as { campaign_id: string; verified: number }[] }))
      ).results ?? []
    for (const j of joins) mine.set(String(j.campaign_id), { joined: true, verified: Number(j.verified) === 1 })
  }
  return rows.map((row) => {
    const idStr = String(row.id)
    const m = mine.get(idStr)
    return {
      id: idStr,
      title: String(row.title ?? ''),
      objective: String(row.objective ?? ''),
      startsAt: Number(row.starts_at ?? 0),
      endsAt: Number(row.ends_at ?? 0),
      instructions: (row.instructions as string | null) ?? null,
      resultSummary: (row.result_summary as string | null) ?? null,
      active: Number(row.active ?? 1) === 1,
      joinedCount: Number((row as Record<string, unknown>)['joined_count'] ?? 0),
      verifiedCount: Number((row as Record<string, unknown>)['verified_count'] ?? 0),
      myJoined: Boolean(m?.joined),
      myVerified: Boolean(m?.verified),
    }
  })
}

async function loadArticles(db: D1Database): Promise<EnvArticle[]> {
  const rows =
    (
      await db
        .prepare(`SELECT id, title, body, topic, sort, published FROM env_articles ORDER BY sort ASC, created_at ASC LIMIT 60`)
        .all<Record<string, unknown>>()
        .catch(() => ({ results: [] as Record<string, unknown>[] }))
    ).results ?? []
  const published = rows.filter((r) => Number(r.published ?? 1) === 1)
  const list = published.length
    ? published.map((r) => ({
        id: String(r.id),
        title: String(r.title ?? ''),
        body: String(r.body ?? ''),
        topic: String(r.topic ?? 'guidance'),
        sort: Number(r.sort ?? 0),
        published: true,
      }))
    : ([
        { id: null, title: 'The seven principles', body: LEAVE_NO_TRACE_PRINCIPLES.map((p) => `${p.title}\n${p.body}`).join('\n\n'), topic: 'guidance', sort: 0, published: true },
      ] as EnvArticle[])
  return list
}

/** The public board: activities, impact, campaigns, articles, my contributions. */
envRoutes.get('/', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  const board = await boardFor(db, user, isAdminUser(c.env, user), isMasterAdmin(c.env, user))
  return privateJson(c, board)
})

envRoutes.get('/activities/:tripId', async (c) => {
  const db = c.get('db')
  const activity = await loadActivity(db, c.req.param('tripId'))
  if (!activity) return c.json({ error: 'Not found.' }, 404)
  const user = c.get('user')
  const contributions = user
    ? (
        await db
          .prepare(
            `SELECT c.hiker_sub, h.name, h.date_of_birth, c.role, c.hours
             FROM env_contributions c JOIN hikers h ON h.sub = c.hiker_sub
             WHERE c.trip_id = ? ORDER BY h.name ASC`,
          )
          .bind(activity.tripId)
          .all<Record<string, unknown>>()
      ).results ?? []
    : []
  const canManage = Boolean(user && (isAdminUser(c.env, user) || (await canManageTrip(db, c, activity.tripId))))
  const roster = canManage
    ? (
        (
          await db
            .prepare(
              `SELECT h.sub, h.name FROM trip_attendance_status a
               JOIN hikers h ON h.sub = a.hiker_sub
               WHERE a.trip_id = ? AND a.status IN ('present','late') ORDER BY h.name ASC`,
            )
            .bind(activity.tripId)
            .all<Record<string, unknown>>()
        ).results ?? []
      ).map((row) => ({ sub: String(row.sub), name: String(row.name ?? 'Member') }))
    : []
  return privateJson(c, {
    activity,
    roster,
    volunteers: contributions
      .filter((row) => !isUnder18((row.date_of_birth as string | null) ?? null))
      .map((row) => ({ name: String(row.name ?? 'Member'), role: String(row.role ?? 'participant') })),
    canManage,
  } as { activity: EnvActivity; roster: { sub: string; name: string }[]; volunteers: { name: string; role: string }[]; canManage: boolean })
})

async function canManageTrip(db: D1Database, c: Context<AppContext>, tripId: string): Promise<boolean> {
  const user = c.get('user')
  if (!user) return false
  if (isAdminUser(c.env, user)) return true
  const trip = await db.prepare(`SELECT id, organizer_sub FROM trips WHERE id = ?`).bind(tripId).first<{ id: string; organizer_sub: string }>()
  if (!trip) return false
  const role = await leaderRoleFor(db, c.env, user, trip)
  return role !== null
}

/** Mark a trip as an environmental activity (admin or its organiser/leader). */
envRoutes.post('/activities/:tripId/mark', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const tripId = c.req.param('tripId')
  if (!(await canManageTrip(db, c, tripId))) {
    return c.json({ error: 'forbidden', message: 'Only an organiser, leader or admin can set up an environmental activity.' }, 403)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const created = await ensureEnvironmentRow(db, tripId, user.sub, {
    kind: typeof body.kind === 'string' ? body.kind : undefined,
    objective: text(body.objective, 1000),
    areaBoundaries: text(body.areaBoundaries, 500),
    supplies: text(body.supplies, 1000),
    disposal: text(body.disposal, 1000),
    safetyNotes: text(body.safetyNotes, 2000),
    permissionsChecked: body.permissionsChecked === true,
  })
  if (!created) {
    await db
      .prepare(
        `UPDATE trip_environment SET kind = ?, objective = COALESCE(?, objective), area_boundaries = COALESCE(?, area_boundaries),
           supplies = COALESCE(?, supplies), disposal = COALESCE(?, disposal), safety_notes = COALESCE(?, safety_notes),
           permissions_checked = ?, updated_at = ? WHERE trip_id = ?`,
      )
      .bind(
        ENV_KIND_KEYS.includes(body.kind as never) ? String(body.kind) : 'cleanup_hike',
        text(body.objective, 1000),
        text(body.areaBoundaries, 500),
        text(body.supplies, 1000),
        text(body.disposal, 1000),
        text(body.safetyNotes, 2000),
        body.permissionsChecked === true ? 1 : 0,
        now(),
        tripId,
      )
      .run()
  }
  await recordAudit(db, { actor: user, action: 'env.activity_marked', targetType: 'trip', targetId: tripId, details: { kind: body.kind ?? null } })
  return privateJson(c, { ok: true, activity: await loadActivity(db, tripId) })
})

/** Verify (or remove) one member's contribution. Attendance must be present. */
envRoutes.post('/activities/:tripId/verify', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const tripId = c.req.param('tripId')
  if (!(await canManageTrip(db, c, tripId))) {
    return c.json({ error: 'forbidden', message: 'Only an organiser, leader or admin can verify participation.' }, 403)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  if (!hikerSub) return c.json({ error: 'Choose a participant.' }, 400)
  const activity = await loadActivity(db, tripId)
  if (!activity) return c.json({ error: 'Not found.' }, 404)
  const result = await verifyContribution(db, {
    tripId,
    hikerSub,
    verifiedBy: user.sub,
    verify: body.verify !== false,
    role: text(body.role, 40) ?? undefined,
    hours: num(body.hours),
    note: text(body.note, 500),
    activityKind: activity.kind,
    activityTitle: activity.title,
  })
  if ('error' in result) return c.json({ error: result.error, message: result.message }, result.status as 400)
  await recordAudit(db, {
    actor: user,
    action: body.verify === false ? 'env.contribution_removed' : 'env.contribution_verified',
    targetType: 'trip',
    targetId: tripId,
    targetLabel: activity.title,
    details: { hikerSub, hours: num(body.hours) },
  })
  return privateJson(c, { ok: true, activity: await loadActivity(db, tripId) })
})

/** Submit the after-activity report. It stays private until an admin approves it. */
envRoutes.post('/activities/:tripId/report', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const tripId = c.req.param('tripId')
  if (!(await canManageTrip(db, c, tripId))) {
    return c.json({ error: 'forbidden', message: 'Only an organiser, leader or admin can write the activity report.' }, 403)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const reportText = text(body.reportText, 4000)
  if (!reportText) return c.json({ error: 'Write what was done in the report.' }, 400)
  const bags = num(body.bagsCollected)
  const weight = num(body.wasteWeightKg)
  const recycledWeight = num(body.recycledWeightKg)
  const env = await db.prepare(`SELECT trip_id FROM trip_environment WHERE trip_id = ?`).bind(tripId).first()
  if (!env) return c.json({ error: 'Mark this trip as an environmental activity first.' }, 400)
  const beforePhotoId = text(body.beforePhotoId, 80)
  const afterPhotoId = text(body.afterPhotoId, 80)
  for (const photoId of [beforePhotoId, afterPhotoId]) {
    if (!photoId) continue
    const photo = await db.prepare(`SELECT id FROM trip_photos WHERE id = ? AND trip_id = ?`).bind(photoId, tripId).first()
    if (!photo) return c.json({ error: 'Choose the before and after photographs from this activity.' }, 400)
  }
  await db
    .prepare(
      `UPDATE trip_environment SET report_status = 'submitted', report_text = ?, bags_collected = ?,
         waste_weight_kg = ?, waste_measured = ?, recycled_weight_kg = ?, recycled_note = ?, outcomes = ?, issues = ?, follow_up = ?,
         before_photo_id = ?, after_photo_id = ?, report_by = ?, report_at = ?, approved_by = NULL, approved_at = NULL, updated_at = ?
       WHERE trip_id = ?`,
    )
    .bind(
      reportText,
      bags != null && bags >= 0 ? Math.round(bags) : null,
      weight != null && weight > 0 ? Math.round(weight * 10) / 10 : null,
      body.wasteMeasured === true && weight != null && weight > 0 ? 1 : 0,
      recycledWeight != null && recycledWeight > 0 ? Math.round(recycledWeight * 10) / 10 : null,
      text(body.recycledNote, 500),
      text(body.outcomes, 2000),
      text(body.issues, 1000),
      text(body.followUp, 1000),
      beforePhotoId,
      afterPhotoId,
      user.sub,
      now(),
      now(),
      tripId,
    )
    .run()
  await recordAudit(db, { actor: user, action: 'env.report_submitted', targetType: 'trip', targetId: tripId, details: { bags, weight } })
  await notifyAllAdmins(db, c.env, {
    type: 'env_report',
    title: 'Environmental report waiting for approval',
    body: 'An organiser submitted a Leave No Trace activity report. Please review it before it is published.',
    link: '/leave-no-trace',
  }).catch(() => undefined)
  return privateJson(c, { ok: true, activity: await loadActivity(db, tripId) })
})

/** Approve or reject a report (organiser of that trip or admin; master admin for approval of others' reports is allowed too). */
envRoutes.post('/activities/:tripId/report-review', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const tripId = c.req.param('tripId')
  const trip = await db
    .prepare(`SELECT id, organizer_sub FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; organizer_sub: string }>()
  if (!trip) return c.json({ error: 'Not found.' }, 404)
  const role = await leaderRoleFor(db, c.env, user, trip)
  if (!role || !canCloseHike(role)) {
    return c.json({ error: 'forbidden', message: 'Only the organiser or an admin can approve an activity report.' }, 403)
  }
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const approve = body.approve !== false
  const env = await db.prepare(`SELECT report_status FROM trip_environment WHERE trip_id = ?`).bind(tripId).first<{ report_status: string }>()
  if (!env) return c.json({ error: 'No report to review.' }, 400)
  if (env.report_status !== 'submitted') return c.json({ error: 'This report is not waiting for review.' }, 409)
  await db
    .prepare(
      `UPDATE trip_environment SET report_status = ?, approved_by = ?, approved_at = ?, updated_at = ? WHERE trip_id = ?`,
    )
    .bind(approve ? 'approved' : 'none', approve ? user.sub : null, approve ? now() : null, now(), tripId)
    .run()
  await recordAudit(db, {
    actor: user,
    action: approve ? 'env.report_approved' : 'env.report_rejected',
    targetType: 'trip',
    targetId: tripId,
    details: {},
  })
  return privateJson(c, { ok: true, activity: await loadActivity(db, tripId) })
})

/* -------------------------------------------------------------------------- */
/* Admin CSV export                                                            */
/* -------------------------------------------------------------------------- */

envRoutes.get('/admin/export', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only an administrator can export impact data.' }, 403)
  const rows = await loadImpactExportRows(db)
  const csv = envImpactToCsv(rows)
  await recordAudit(db, { actor: user, action: 'env.impact_exported', targetType: 'environment', targetId: 'impact', details: { rows: rows.length } })
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="adventur-next-environmental-impact.csv"',
    },
  })
})

/* -------------------------------------------------------------------------- */
/* Campaigns                                                                   */
/* -------------------------------------------------------------------------- */

envRoutes.post('/campaigns', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only an administrator can start a campaign.' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const title = text(body.title, 160)
  const objective = text(body.objective, 2000)
  const startsAt = num(body.startsAt)
  const endsAt = num(body.endsAt)
  if (!title || !objective || !startsAt || !endsAt || endsAt <= startsAt) {
    return c.json({ error: 'Give the campaign a title, an objective and valid dates.' }, 400)
  }
  const campaignId = id()
  const at = now()
  await db
    .prepare(
      `INSERT INTO env_campaigns (id, title, objective, starts_at, ends_at, instructions, result_summary, active, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, ?, ?, ?)`,
    )
    .bind(campaignId, title, objective, Math.round(startsAt), Math.round(endsAt), text(body.instructions, 2000), user!.sub, at, at)
    .run()
  await recordAudit(db, { actor: user, action: 'env.campaign_created', targetType: 'campaign', targetId: campaignId, targetLabel: title, details: {} })
  const board = await boardFor(db, user, true, isMasterAdmin(c.env, user))
  return privateJson(c, { ok: true, board }, 201)
})

envRoutes.post('/campaigns/:id/join', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!user) return c.json({ error: 'Unauthorized.' }, 401)
  const campaignId = c.req.param('id')
  const campaign = await db
    .prepare(`SELECT id, title, active, ends_at FROM env_campaigns WHERE id = ?`)
    .bind(campaignId)
    .first<{ id: string; title: string; active: number; ends_at: number }>()
  if (!campaign) return c.json({ error: 'Not found.' }, 404)
  if (Number(campaign.active) !== 1 || Number(campaign.ends_at) < now()) {
    return c.json({ error: 'This campaign is closed.' }, 409)
  }
  await db
    .prepare(`INSERT OR IGNORE INTO env_campaign_joins (campaign_id, hiker_sub, joined_at, verified) VALUES (?, ?, ?, 0)`)
    .bind(campaignId, user.sub, now())
    .run()
  const board = await boardFor(db, user, isAdminUser(c.env, user), isMasterAdmin(c.env, user))
  return privateJson(c, { ok: true, board })
})

envRoutes.post('/campaigns/:id/verify', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only an administrator can verify campaign participation.' }, 403)
  const campaignId = c.req.param('id')
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const hikerSub = typeof body.hikerSub === 'string' ? body.hikerSub.trim() : ''
  if (!hikerSub) return c.json({ error: 'Choose a participant.' }, 400)
  await db
    .prepare(`UPDATE env_campaign_joins SET verified = ? WHERE campaign_id = ? AND hiker_sub = ?`)
    .bind(body.verify === false ? 0 : 1, campaignId, hikerSub)
    .run()
  await recordAudit(db, { actor: user, action: 'env.campaign_verified', targetType: 'campaign', targetId: campaignId, details: { hikerSub } })
  const board = await boardFor(db, user, true, isMasterAdmin(c.env, user))
  return privateJson(c, { ok: true, board })
})

envRoutes.patch('/campaigns/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  await db
    .prepare(
      `UPDATE env_campaigns SET title = COALESCE(?, title), objective = COALESCE(?, objective),
         instructions = COALESCE(?, instructions), result_summary = COALESCE(?, result_summary),
         active = COALESCE(?, active), updated_at = ? WHERE id = ?`,
    )
    .bind(text(body.title, 160), text(body.objective, 2000), text(body.instructions, 2000), text(body.resultSummary, 2000), typeof body.active === 'boolean' ? (body.active ? 1 : 0) : null, now(), c.req.param('id'))
    .run()
  await recordAudit(db, { actor: user, action: 'env.campaign_updated', targetType: 'campaign', targetId: c.req.param('id'), details: {} })
  const board = await boardFor(db, user, true, isMasterAdmin(c.env, user))
  return privateJson(c, { ok: true, board })
})

/* -------------------------------------------------------------------------- */
/* Articles (Hike Responsibly)                                                 */
/* -------------------------------------------------------------------------- */

envRoutes.post('/admin/articles', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden', message: 'Only an administrator can publish guidance.' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  const title = text(body.title, 160)
  const bodyText = text(body.body, 8000)
  if (!title || !bodyText) return c.json({ error: 'Give the article a title and text.' }, 400)
  const articleId = id()
  const at = now()
  await db
    .prepare(
      `INSERT INTO env_articles (id, title, body, topic, sort, published, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(articleId, title, bodyText, text(body.topic, 60) ?? 'guidance', Math.round(num(body.sort) ?? 0), body.published === false ? 0 : 1, user!.sub, at, at)
    .run()
  await recordAudit(db, { actor: user, action: 'env.article_created', targetType: 'article', targetId: articleId, targetLabel: title, details: {} })
  const board = await boardFor(db, user, true, isMasterAdmin(c.env, user))
  return privateJson(c, { ok: true, board }, 201)
})

envRoutes.patch('/admin/articles/:id', async (c) => {
  const db = c.get('db')
  const user = c.get('user')
  if (!isAdminUser(c.env, user)) return c.json({ error: 'forbidden' }, 403)
  const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>
  await db
    .prepare(
      `UPDATE env_articles SET title = COALESCE(?, title), body = COALESCE(?, body), topic = COALESCE(?, topic),
         sort = COALESCE(?, sort), published = COALESCE(?, published), updated_at = ? WHERE id = ?`,
    )
    .bind(text(body.title, 160), text(body.body, 8000), text(body.topic, 60), num(body.sort) != null ? Math.round(num(body.sort)!) : null, typeof body.published === 'boolean' ? (body.published ? 1 : 0) : null, now(), c.req.param('id'))
    .run()
  await recordAudit(db, { actor: user, action: 'env.article_updated', targetType: 'article', targetId: c.req.param('id'), details: {} })
  const board = await boardFor(db, user, true, isMasterAdmin(c.env, user))
  return privateJson(c, { ok: true, board })
})
