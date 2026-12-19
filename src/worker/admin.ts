import type { FreebuffUser } from '@freebuff/auth'
import { isAllowedOriginRequest } from './cors'
import type { Env, AppContext } from './env'
import { Hono, type Context } from 'hono'
import { findDuplicateGroups, type CandidateTrip } from '../shared/trip-duplicates'
import type { SafetyIncidentSummary, SafetyReviewData, SafetyReviewItem } from '../shared/safety-review'
import type { HikeClosing, HikeOutcome } from '../shared/types'
import { recordAudit, rowToAuditEntry } from './audit'
export { recordAudit }
import { isSocialEventSql, isSocialTitleSql, notGeneratedTripSql } from './db'
import { changeAlertText, sendWhatsApp } from './whatsapp'

function parseEmails(value: string | null | undefined): Set<string> {
  if (!value) return new Set()
  return new Set(
    value
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
  )
}

// ---------------------------------------------------------------------------
// Stored allowlist – promotions write to site_settings.admin_emails because
// env.ADMIN_EMAILS is fixed at deploy time. The isolate keeps that row in
// memory (one D1 read a minute, not one per check) so isAdminUser() stays
// synchronous and a promotion survives isolate recycling.
// ---------------------------------------------------------------------------

let storedAdmins: { emails: Set<string>; readAt: number } | null = null
const STORED_ADMIN_TTL_MS = 60_000

/** Replaces the cached copy of the stored row, e.g. right after a write. */
export function rememberStoredAdmins(value: string | Iterable<string>): void {
  const emails = typeof value === 'string' ? parseEmails(value) : new Set(Array.from(value, (e) => e.toLowerCase()))
  storedAdmins = { emails, readAt: Date.now() }
}

/** Drops the cached copy, so the next request re-reads the stored row. */
export function forgetStoredAdmins(): void {
  storedAdmins = null
}

/** Reads the stored row when the cached copy is missing or a minute old. */
export async function refreshStoredAdmins(db: D1Database): Promise<void> {
  if (storedAdmins && Date.now() - storedAdmins.readAt < STORED_ADMIN_TTL_MS) return
  try {
    const row = await db.prepare(`SELECT value FROM site_settings WHERE key = 'admin_emails'`).first<{ value: string }>()
    rememberStoredAdmins(row?.value ?? '')
  } catch (error) {
    // A read failure must not hand admin routes to nobody: keep whatever was
    // cached and let the env allowlist carry on.
    console.error('[admin] could not read the stored admin allowlist', error)
    if (!storedAdmins) rememberStoredAdmins('')
  }
}

// ---------------------------------------------------------------------------
// Helper: the effective allowlist – deployed ADMIN_EMAILS plus the stored row.
// Exported so the adminManager, routes, and UI can check admin status.
// ---------------------------------------------------------------------------

export function adminEmails(env: Env): Set<string> {
  const emails = parseEmails(env.ADMIN_EMAILS)
  for (const email of storedAdmins?.emails ?? []) emails.add(email)
  return emails
}

// ---------------------------------------------------------------------------
// isAdminUser – check whether a signed-in user is an admin by email allowlist.
// Exported for backward compatibility with existing route imports.
// -------------------------------------------------------------------------*/

/** Check whether a signed-in user is an admin by email allowlist. */
export function isAdminUser(env: Env, user: Pick<FreebuffUser, 'email'> | null | undefined): boolean {
  const email = user?.email?.trim().toLowerCase()
  if (!email) return false
  // ADMIN_EMAILS from the deployment, plus anyone promoted in the site itself
  // (kept in site_settings and refreshed by the API middleware).
  //
  // A master admin is an admin everywhere. The lists are configured separately,
  // so without this a mailbox named only in MASTER_ADMIN_EMAIL would be refused
  // by every admin-gated route (brand, gallery, site content, planning hikes,
  // promote/demote) and the client would hide those screens from them too.
  return adminEmails(env).has(email) || masterEmails(env).has(email)
}

// ---------------------------------------------------------------------------
// Master admins – allowed to edit/delete hiker records and promote admins.
// Configured with MASTER_ADMIN_EMAIL, which may hold a comma-separated list so
// a lost mailbox never locks the community out of master controls. Ordinary
// admins never qualify, even when they appear in ADMIN_EMAILS.
// -------------------------------------------------------------------------*/

export function masterEmails(env: Env): Set<string> {
  return parseEmails(env.MASTER_ADMIN_EMAIL)
}

/**
 * The one gate for master-only, same-origin admin actions. Returns a ready
 * response when the caller is not allowed, so callers can `if (denied) return denied`.
 */
export function masterGuard(c: Context<AppContext>, requireSameOrigin = true): Response | null {
  if (!isMasterAdmin(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only a master admin can do this.' }, 403)
  }
  if (requireSameOrigin && !isAllowedOriginRequest(c.req.raw, c.env)) {
    return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  }
  return null
}

/**
 * The gate for admin-level, same-origin actions that both ordinary admins and
 * master admins may perform (for example reviewing participation requests).
 */
export function adminGuard(c: Context<AppContext>, requireSameOrigin = true): Response | null {
  if (!isAdminUser(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only an admin or master admin can do this.' }, 403)
  }
  if (requireSameOrigin && !isAllowedOriginRequest(c.req.raw, c.env)) {
    return c.json({ error: 'forbidden', message: 'Cross-origin request refused.' }, 403)
  }
  return null
}

export function isMasterAdmin(env: Env, user: Pick<FreebuffUser, 'email'> | null | undefined): boolean {
  const email = user?.email?.trim().toLowerCase()
  if (!email) return false
  return masterEmails(env).has(email)
}

// ---------------------------------------------------------------------------
// adminManager – Hono-based admin promotion/demotion API.
// Exposed as /api/admin/* from index.ts.
// -------------------------------------------------------------------------*/

export const adminManager = new Hono<AppContext>()

// POST /api/admin/whatsapp-test – sends one test alert so the master can verify
// the Sent key, template and phone number without waiting for a real change.
adminManager.post('/whatsapp-test', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const actor = c.get('user').email?.trim() || 'master admin'
  const text = changeAlertText({
    actor,
    description: 'Test alert — WhatsApp change notifications are working.',
  })
  const result = await sendWhatsApp(c.env, text)
  if (!result.ok) {
    return c.json({ error: result.reason, message: result.message }, result.reason === 'not_configured' ? 503 : 502)
  }
  return c.json({ ok: true })
})

// GET /api/admin/audit – recent audit entries, newest first. Master-only.
adminManager.get('/audit', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const limit = Math.min(Math.max(Number(c.req.query('limit') ?? 20), 1), 100)
  const rows = await c
    .get('db')
    .prepare(
      `SELECT id, created_at, actor_sub, actor_email, action, target_type, target_id, target_label, details, ip, user_agent, method, path, status, request_id, outcome
         FROM audit_log ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(limit)
    .all<Record<string, unknown>>()
  return c.json({ items: (rows.results ?? []).map(rowToAuditEntry) })
})

/**
 * GET /api/admin/safety-review – every hike with a safety record still open,
 * newest hike first. Master-admin only: incident notes and follow-up actions
 * are operational records, so no other role sees this list.
 *
 * A hike is open when its closing checklist is missing after the hike has
 * started, someone is not accounted for, the closing checklist or an
 * incident report records an incident, or a follow-up action still needs
 * work. A clean, saved closing checklist with no incident report is not
 * listed.
 */
adminManager.get('/safety-review', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const at = Date.now()
  // One read for every hike that could be open. The closing checklist and the
  // incident reports are small, leader-only tables, so no other hike is read.
  const openRows =
    (
      await db
        .prepare(
          `SELECT p.id AS trip_id, p.title, p.meet_at, p.ends_at, p.status, p.category,
                  org.name AS organizer_name, t.name AS trail_name,
                  cl.leader_sub, cl.all_accounted, cl.accounted_note, cl.outcome,
                  cl.incidents AS closing_incidents, cl.incident_notes,
                  cl.follow_up AS closing_follow_up, cl.follow_up_notes,
                  cl.closed_at, cl.updated_at
           FROM trips p
           LEFT JOIN trails t ON t.id = p.trail_id
           LEFT JOIN hikers org ON org.sub = p.organizer_sub
           LEFT JOIN hike_closings cl ON cl.trip_id = p.id
           WHERE p.status = 'open'
             AND ${notGeneratedTripSql('p')}
             AND (
               p.meet_at <= ?
               OR cl.trip_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM trip_incidents i WHERE i.trip_id = p.id)
             )
           ORDER BY p.meet_at DESC
           LIMIT 500`,
        )
        .bind(at)
        .all<Record<string, unknown>>()
    ).results ?? []

  const closingByTrip = new Map<string, HikeClosing>()
  const tripMeta = new Map<string, Record<string, unknown>>()
  for (const row of openRows) {
    const tripId = String(row.trip_id)
    tripMeta.set(tripId, row)
    if (row.closed_at == null) continue
    closingByTrip.set(tripId, {
      tripId,
      allAccounted: Number(row.all_accounted) === 1,
      accountedNote: (row.accounted_note as string | null) ?? null,
      outcome: (row.outcome === 'stopped_early' ? 'stopped_early' : 'completed') as HikeOutcome,
      incidents: Number(row.closing_incidents) === 1,
      incidentNotes: (row.incident_notes as string | null) ?? null,
      followUp: Number(row.closing_follow_up) === 1,
      followUpNotes: (row.follow_up_notes as string | null) ?? null,
      closedAt: Number(row.closed_at),
      updatedAt: Number(row.updated_at),
    })
  }

  const incidentRows =
    (
      await db
        .prepare(
          `SELECT i.id, i.trip_id, i.category, i.description, i.people,
                  i.immediate_action, i.escalation, i.follow_up,
                  i.occurred_at, i.created_at, h.name AS created_name
           FROM trip_incidents i
           LEFT JOIN hikers h ON h.sub = i.created_by
           ORDER BY i.occurred_at DESC, i.created_at DESC
           LIMIT 1000`,
        )
        .all<Record<string, unknown>>()
    ).results ?? []
  const incidentsByTrip = new Map<string, SafetyIncidentSummary[]>()
  for (const row of incidentRows) {
    const tripId = String(row.trip_id)
    if (!tripMeta.has(tripId)) continue
    const list = incidentsByTrip.get(tripId) ?? []
    list.push({
      id: String(row.id),
      category: String(row.category),
      description: String(row.description),
      people: (row.people as string | null) ?? null,
      immediateAction: (row.immediate_action as string | null) ?? null,
      escalation: (row.escalation as string | null) ?? null,
      followUp: (row.follow_up as string | null) ?? null,
      occurredAt: Number(row.occurred_at),
      createdAt: Number(row.created_at),
      createdByName: (row.created_name as string | null) ?? null,
    })
    incidentsByTrip.set(tripId, list)
  }

  const items: SafetyReviewItem[] = []
  for (const row of openRows) {
    const tripId = String(row.trip_id)
    const closing = closingByTrip.get(tripId) ?? null
    const incidents = incidentsByTrip.get(tripId) ?? []
    const closingMissing = !closing && Number(row.meet_at) <= at
    const notAccounted = Boolean(closing && !closing.allAccounted)
    const hasIncidents = Boolean(closing?.incidents) || incidents.length > 0
    const hasFollowUp =
      Boolean(closing?.followUp) || incidents.some((incident) => Boolean(incident.followUp?.trim()))
    if (!closingMissing && !notAccounted && !hasIncidents && !hasFollowUp) continue
    items.push({
      tripId,
      title: String(row.title),
      meetAt: Number(row.meet_at),
      endsAt: row.ends_at == null ? null : Number(row.ends_at),
      status: String(row.status),
      category: String(row.category),
      organizerName: (row.organizer_name as string | null) ?? null,
      trailName: (row.trail_name as string | null) ?? null,
      closing,
      incidents,
      closingMissing,
      notAccounted,
      hasIncidents,
      hasFollowUp,
    })
  }

  const data: SafetyReviewData = {
    items,
    counts: {
      hikes: items.length,
      missingClosing: items.filter((item) => item.closingMissing).length,
      notAccounted: items.filter((item) => item.notAccounted).length,
      withIncidents: items.filter((item) => item.hasIncidents).length,
      incidents: items.reduce((sum, item) => sum + item.incidents.length, 0),
      withFollowUp: items.filter((item) => item.hasFollowUp).length,
    },
  }
  c.header('Cache-Control', 'private, no-store')
  return c.json(data)
})

// Master-only view of the trails the library is currently hiding, with the
// reason. `reason` is 'title' when the name itself reads as an event, 'trips'
// when every trip on the trail is a social event, or 'both'.
adminManager.get('/hidden-trails', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const db = c.get('db')
  const socialEventSql = isSocialEventSql('p')
  const socialTitleSql = isSocialTitleSql('t')
  const socialTitleTripSql = isSocialTitleSql('p', 'title')
  const rows = await db
    .prepare(
      `SELECT t.id, t.name, t.region,
         ${socialTitleSql} AS title_social,
         (SELECT COUNT(*) FROM trips p WHERE p.trail_id = t.id AND ${notGeneratedTripSql('p')}) AS trip_count,
         (SELECT COUNT(*) FROM trips p WHERE p.trail_id = t.id AND ${notGeneratedTripSql('p')} AND (${socialEventSql} OR ${socialTitleTripSql})) AS social_trip_count
       FROM trails t
       WHERE COALESCE(t.library_override, 0) = 0
         AND (
           ${socialTitleSql}
           OR EXISTS (
             SELECT 1 FROM trips p WHERE p.trail_id = t.id
             GROUP BY p.trail_id
             HAVING COUNT(*) = SUM(${socialEventSql} OR ${socialTitleTripSql})
           )
         )
       ORDER BY t.name COLLATE NOCASE`,
    )
    .all<Record<string, unknown>>()
  const items = (rows.results ?? []).map((row) => {
    const titleSocial = Number(row.title_social ?? 0) === 1
    const tripCount = Number(row.trip_count ?? 0)
    const socialTripCount = Number(row.social_trip_count ?? 0)
    const tripsAllSocial = tripCount > 0 && tripCount === socialTripCount
    const reason = titleSocial && tripsAllSocial ? 'both' : titleSocial ? 'title' : 'trips'
    return {
      id: String(row.id),
      name: String(row.name ?? ''),
      region: String(row.region ?? ''),
      reason,
      tripCount,
      socialTripCount,
    }
  })
  c.header('Cache-Control', 'private, no-store')
  return c.json({ items })
})

// Master admin restores a hidden trail to the library by overriding the filter.
adminManager.post('/trails/:id/show-in-library', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const id = c.req.param('id')
  const row = await db.prepare(`SELECT id, name FROM trails WHERE id = ?`).bind(id).first<{ id: string; name: string }>()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  await db.prepare(`UPDATE trails SET library_override = 1, updated_at = ? WHERE id = ?`).bind(Date.now(), id).run()
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'trail.restore-to-library',
    targetType: 'trail',
    targetId: id,
    targetLabel: row.name,
  })
  return c.json({ ok: true })
})

// Undo an override, so the filter applies again.
adminManager.delete('/trails/:id/show-in-library', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const id = c.req.param('id')
  const row = await db.prepare(`SELECT id, name FROM trails WHERE id = ?`).bind(id).first<{ id: string; name: string }>()
  if (!row) return c.json({ error: 'Not found.' }, 404)
  await db.prepare(`UPDATE trails SET library_override = 0, updated_at = ? WHERE id = ?`).bind(Date.now(), id).run()
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'trail.re-hide',
    targetType: 'trail',
    targetId: id,
    targetLabel: row.name,
  })
  return c.json({ ok: true })
})

// GET /api/admin/list – return current admin email list (for debugging/UI).
// Admin-only: these are real addresses, and ADMIN_EMAILS can hold the master's.
adminManager.get('/list', async (c) => {
  if (!isAdminUser(c.env, c.get('user')) && !isMasterAdmin(c.env, c.get('user'))) {
    return c.json({ error: 'forbidden', message: 'Only admins can read the admin list.' }, 403)
  }
  const emails = adminEmails(c.env)
  return c.json({ adminEmails: Array.from(emails).sort() })
})

// POST /api/admin/promote – master admin promotes a user to admin.
// Body: { email: string }
// Only a master admin (MASTER_ADMIN_EMAIL, if configured) may call this.
// Also the calling user must already be an admin.
adminManager.post('/promote', async (c) => {
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in first.' }, 401)

  const masters = masterEmails(c.env)
  const targetEmail = (await c.req.json<{ email: string }>()).email.trim().toLowerCase()

  // If master admins are configured, verify the calling user is one of them
  if (masters.size && !isMasterAdmin(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only a master admin can promote users.' }, 403)
  }

  // The calling user must already be an admin
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'You must be an admin to promote others.' }, 403)
  }

  // site_settings is the durable allowlist; env.ADMIN_EMAILS is baked into every
  // deployment, so the stored row is what makes a promotion outlive the isolate.
  const existing = adminEmails(c.env)
  existing.add(targetEmail)

  const db = c.get('db')
  const stored = Array.from(existing).sort()
  await db.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES ('admin_emails', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(stored.join(','), Date.now()).run()
  rememberStoredAdmins(stored)

  return c.json({ ok: true, promoted: targetEmail, adminCount: stored.length })
})

// POST /api/admin/demote – master admin removes admin status from a user.
// Body: { email: string }
adminManager.post('/demote', async (c) => {
  const user = c.get('user')
  if (!user) return c.json({ error: 'unauthorized', message: 'Sign in first.' }, 401)

  const masters = masterEmails(c.env)
  const targetEmail = (await c.req.json<{ email: string }>()).email.trim().toLowerCase()

  if (masters.size && !isMasterAdmin(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'Only a master admin can demote users.' }, 403)
  }

  // The calling user must already be an admin
  if (!isAdminUser(c.env, user)) {
    return c.json({ error: 'forbidden', message: 'You must be an admin to demote others.' }, 403)
  }

  const existing = adminEmails(c.env)
  if (!existing.has(targetEmail)) {
    return c.json({ error: 'not found', message: 'That email is not currently an admin.' }, 404)
  }
  // The stored row can only add to ADMIN_EMAILS, so a deployment-level admin has
  // to be removed from that variable instead of quietly staying an admin here.
  if (parseEmails(c.env.ADMIN_EMAILS).has(targetEmail)) {
    return c.json(
      { error: 'in_env', message: `${targetEmail} is set in ADMIN_EMAILS for this deployment. Remove it there to demote them.` },
      409,
    )
  }

  const newList = Array.from(existing).filter((e) => e !== targetEmail).sort()

  const db = c.get('db')
  await db.prepare(
    `INSERT INTO site_settings (key, value, updated_at) VALUES ('admin_emails', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(newList.join(','), Date.now()).run()
  rememberStoredAdmins(newList)

  return c.json({ ok: true, demoted: targetEmail, adminCount: newList.length })
})

// ---------------------------------------------------------------------------
// Demo profiles – the starter members that ship with the seed (`seed:hemraj`
// and friends). Removing them is the narrow, safe counterpart to clearing all
// starter content: only those profiles and what only they own go away. The
// group profile `seed:community` is never a candidate, and nothing that owns a
// trail is ever deleted, so the trail library and real members are untouched.
// ---------------------------------------------------------------------------

const COMMUNITY_SUB = 'seed:community'
const DEMO_PROFILE = `sub LIKE 'seed:%' AND sub <> '${COMMUNITY_SUB}'`

async function demoProfiles(db: D1Database) {
  const rows = await db
    .prepare(
      `SELECT h.sub, h.name,
         (SELECT COUNT(*) FROM logs l WHERE l.hiker_sub = h.sub) AS logs,
         (SELECT COUNT(*) FROM rsvps r WHERE r.hiker_sub = h.sub) AS rsvps,
         (SELECT COUNT(*) FROM trip_photos p WHERE p.uploader_sub = h.sub) AS photos,
         (SELECT COUNT(*) FROM trips p WHERE p.organizer_sub = h.sub AND ${notGeneratedTripSql('p')}) AS trips,
         (SELECT COUNT(*) FROM trails t WHERE t.created_by = h.sub) AS trails
       FROM hikers h WHERE ${DEMO_PROFILE}
       ORDER BY h.name COLLATE NOCASE`,
    )
    .all<Record<string, unknown>>()
  return (rows.results ?? []).map((r) => ({
    sub: String(r.sub),
    name: String(r.name ?? ''),
    logs: Number(r.logs ?? 0),
    rsvps: Number(r.rsvps ?? 0),
    photos: Number(r.photos ?? 0),
    trips: Number(r.trips ?? 0),
    trails: Number(r.trails ?? 0),
  }))
}

adminManager.get('/demo-profiles', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  return c.json({ ok: true, profiles: await demoProfiles(c.get('db')) })
})

adminManager.post('/demo-profiles/remove', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const db = c.get('db')
  const candidates = await demoProfiles(db)
  const community = await db.prepare(`SELECT sub FROM hikers WHERE sub = ?`).bind(COMMUNITY_SUB).first<{ sub: string }>()
  const removed: { sub: string; name: string; logs: number; rsvps: number; photos: number }[] = []
  const skipped: { sub: string; name: string; reason: string }[] = []
  const files = new Set<string>()

  for (const profile of candidates) {
    // A profile that created trails is left alone: deleting it would take the
    // group's trail content with it, which this action must never do.
    if (profile.trails > 0) {
      skipped.push({ sub: profile.sub, name: profile.name, reason: 'created trails' })
      continue
    }
    // Their scheduled hikes stay on the calendar, handed to the group profile.
    if (profile.trips > 0 && !community) {
      skipped.push({ sub: profile.sub, name: profile.name, reason: 'organises hikes and the group profile is missing' })
      continue
    }

    const photoKeys = await db
      .prepare(
        `SELECT object_key FROM trip_photos WHERE uploader_sub = ?
         UNION SELECT object_key FROM gallery_photos WHERE created_by = ?`,
      )
      .bind(profile.sub, profile.sub)
      .all<{ object_key: string }>()
    for (const row of photoKeys.results ?? []) if (row.object_key) files.add(row.object_key)

    await db.batch([
      db.prepare(`DELETE FROM logs WHERE hiker_sub = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM rsvps WHERE hiker_sub = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM hike_attendance WHERE hiker_sub = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM trip_photos WHERE uploader_sub = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM trip_photo_tags WHERE hiker_sub = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM gallery_photos WHERE created_by = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM ascent_claims WHERE hiker_sub = ?`).bind(profile.sub),
      db.prepare(`DELETE FROM safety_alerts WHERE hiker_sub = ?`).bind(profile.sub),
      db.prepare(`UPDATE trips SET organizer_sub = ? WHERE organizer_sub = ?`).bind(COMMUNITY_SUB, profile.sub),
      db.prepare(`DELETE FROM hikers WHERE sub = ?`).bind(profile.sub),
    ])
    removed.push({ sub: profile.sub, name: profile.name, logs: profile.logs, rsvps: profile.rsvps, photos: profile.photos })
  }

  if (c.env.FILES) {
    for (const key of files) {
      try {
        await c.env.FILES.delete(key)
      } catch (error) {
        console.error('[admin] could not delete a demo profile file', key, error)
      }
    }
  }

  return c.json({
    ok: true,
    removed: removed.length,
    logsRemoved: removed.reduce((sum, r) => sum + r.logs, 0),
    profiles: removed,
    skipped,
    remaining: await demoProfiles(db),
  })
})

// ---------------------------------------------------------------------------
// The same hike listed twice. Imported events and member-created hikes rarely
// share a title, so the detector compares meetup times and shared words rather
// than titles alone. It only ever suggests: the master admin picks the survivor,
// because only they can tell a true duplicate from two hikes that really do
// start in the same place at the same hour.
// ---------------------------------------------------------------------------

/**
 * The merge, as plain statements so the order can be tested without a Worker.
 * Attendance first, then the rows that hang off the hike, and only then the hike
 * itself: if any step fails, the surviving listing is still complete.
 */
export function tripMergePlan(keep: string, drop: string): { sql: string; binds: string[] }[] {
  return [
    // Attendance. OR IGNORE covers the unique (trip_id, hiker_sub) indexes, so a
    // hiker who somehow responded to both listings ends up with one row.
    { sql: `UPDATE OR IGNORE rsvps SET trip_id = ? WHERE trip_id = ?`, binds: [keep, drop] },
    { sql: `DELETE FROM rsvps WHERE trip_id = ?`, binds: [drop] },
    { sql: `UPDATE OR IGNORE ascent_claims SET trip_id = ? WHERE trip_id = ?`, binds: [keep, drop] },
    { sql: `DELETE FROM ascent_claims WHERE trip_id = ?`, binds: [drop] },
    { sql: `UPDATE OR IGNORE hike_attendance SET trip_id = ? WHERE trip_id = ?`, binds: [keep, drop] },
    { sql: `DELETE FROM hike_attendance WHERE trip_id = ?`, binds: [drop] },
    // A hiker who logged both listings would earn the trail twice; the log they
    // already have on the surviving hike is the one that counts.
    {
      sql: `DELETE FROM logs WHERE trip_id = ? AND EXISTS (SELECT 1 FROM logs x WHERE x.trip_id = ? AND x.hiker_sub = logs.hiker_sub)`,
      binds: [drop, keep],
    },
    { sql: `UPDATE logs SET trip_id = ? WHERE trip_id = ?`, binds: [keep, drop] },
    { sql: `UPDATE trip_photos SET trip_id = ? WHERE trip_id = ?`, binds: [keep, drop] },
    // One poster per hike: the most recently posted flyer survives.
    {
      sql: `UPDATE trip_photos SET is_poster = 0 WHERE trip_id = ? AND is_poster = 1
            AND created_at < (SELECT MAX(created_at) FROM trip_photos WHERE trip_id = ? AND is_poster = 1)`,
      binds: [keep, keep],
    },
    { sql: `DELETE FROM trips WHERE id = ?`, binds: [drop] },
  ]
}

adminManager.get('/duplicate-trips', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const rows = await c
    .get('db')
    .prepare(
      `SELECT p.id, p.title, p.meet_at, p.trail_id,
              h.name AS organizer_name,
              (SELECT COUNT(*) FROM rsvps r WHERE r.trip_id = p.id AND r.status IN ('accepted', 'checked_in')) AS going
       FROM trips p JOIN hikers h ON h.sub = p.organizer_sub
       ORDER BY p.meet_at ASC`,
    )
    .all<Record<string, unknown>>()
  const trips: CandidateTrip[] = (rows.results ?? []).map((row) => ({
    id: String(row.id),
    title: String(row.title),
    meetAt: Number(row.meet_at),
    trailId: (row.trail_id as string | null) ?? null,
    going: Number(row.going ?? 0),
    organizer: String(row.organizer_name),
  }))
  c.header('Cache-Control', 'private, no-store')
  return c.json({ groups: findDuplicateGroups(trips) })
})

/**
 * Merges one listing into another, keeping the RSVPs of both. The loser is
 * deleted only after its people, photos and logbook rows have moved, and every
 * move is counted so the result can be reported. Attendance conflicts keep the
 * survivor's row: the leader chose it, so its status wins.
 */
adminManager.post('/duplicate-trips/:drop/merge-into/:keep', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const db = c.get('db')
  const drop = c.req.param('drop')
  const keep = c.req.param('keep')
  if (drop === keep) return c.json({ error: 'Pick two different hikes.' }, 400)
  const [going, staying] = await Promise.all([
    db.prepare(`SELECT id, title FROM trips WHERE id = ?`).bind(drop).first<{ id: string; title: string }>(),
    db.prepare(`SELECT id, title FROM trips WHERE id = ?`).bind(keep).first<{ id: string; title: string }>(),
  ])
  if (!going) return c.json({ error: 'Not found', message: 'The hike being merged no longer exists.' }, 404)
  if (!staying) return c.json({ error: 'Not found', message: 'The hike to keep does not exist.' }, 404)

  const count = async (sql: string, ...binds: string[]) =>
    Number((await db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0)

  const summary = {
    rsvpsMoved: await count(
      `SELECT COUNT(*) AS n FROM rsvps WHERE trip_id = ? AND hiker_sub NOT IN (SELECT hiker_sub FROM rsvps WHERE trip_id = ?)`,
      drop,
      keep,
    ),
    rsvpsDuplicate: await count(
      `SELECT COUNT(*) AS n FROM rsvps WHERE trip_id = ? AND hiker_sub IN (SELECT hiker_sub FROM rsvps WHERE trip_id = ?)`,
      drop,
      keep,
    ),
    logsSkipped: await count(
      `SELECT COUNT(*) AS n FROM logs WHERE trip_id = ? AND EXISTS (SELECT 1 FROM logs x WHERE x.trip_id = ? AND x.hiker_sub = logs.hiker_sub)`,
      drop,
      keep,
    ),
    photosMoved: await count(`SELECT COUNT(*) AS n FROM trip_photos WHERE trip_id = ?`, drop),
  }

  await db.batch(tripMergePlan(keep, drop).map((step) => db.prepare(step.sql).bind(...step.binds)))

  await recordAudit(db, {
    actor: c.get('user'),
    action: 'trip.merge',
    targetType: 'trip',
    targetId: drop,
    targetLabel: going.title,
    details: { kept: keep, keptTitle: staying.title, ...summary },
  })

  return c.json({ ok: true, kept: { id: keep, title: staying.title }, removed: { id: drop, title: going.title }, ...summary })
})

// ---------------------------------------------------------------------------
// Merge two profiles for the same person. The sign-in subject is fixed per
// mailbox, so the account that holds the master login has to be the survivor;
// this moves everything the other row owns onto it before deleting it, and
// reports every count so nothing disappears silently.
// ---------------------------------------------------------------------------

adminManager.post('/hikers/:source/merge-into/:target', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const db = c.get('db')
  const source = c.req.param('source')
  const target = c.req.param('target')
  if (source === target) return c.json({ error: 'Pick two different profiles.' }, 400)

  const [from, into] = await Promise.all([
    db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(source).first<Record<string, unknown>>(),
    db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(target).first<Record<string, unknown>>(),
  ])
  if (!from) return c.json({ error: 'Not found', message: 'The profile being merged no longer exists.' }, 404)
  if (!into) return c.json({ error: 'Not found', message: 'The profile to merge into does not exist.' }, 404)

  const count = async (sql: string, ...binds: string[]) =>
    Number((await db.prepare(sql).bind(...binds).first<{ n: number }>())?.n ?? 0)

  const before = {
    logs: await count(`SELECT COUNT(*) AS n FROM logs WHERE hiker_sub = ?`, source),
    trails: await count(`SELECT COUNT(*) AS n FROM trails WHERE created_by = ?`, source),
    trips: await count(`SELECT COUNT(*) AS n FROM trips WHERE organizer_sub = ?`, source),
    rsvps: await count(`SELECT COUNT(*) AS n FROM rsvps WHERE hiker_sub = ?`, source),
    photos: await count(`SELECT COUNT(*) AS n FROM trip_photos WHERE uploader_sub = ?`, source),
    gallery: await count(`SELECT COUNT(*) AS n FROM gallery_photos WHERE created_by = ?`, source),
  }

  // Logbook rows survive one-to-one except a genuine duplicate (same trail and
  // date as a log the target already has), which would double-count its stats.
  const duplicates = await count(
    `SELECT COUNT(*) AS n FROM logs WHERE hiker_sub = ? AND EXISTS (
       SELECT 1 FROM logs t WHERE t.hiker_sub = ? AND t.trail_name = logs.trail_name AND t.hiked_on = logs.hiked_on)`,
    source,
    target,
  )

  await db.batch([
    db.prepare(`DELETE FROM logs WHERE hiker_sub = ? AND EXISTS (SELECT 1 FROM logs t WHERE t.hiker_sub = ? AND t.trail_name = logs.trail_name AND t.hiked_on = logs.hiked_on)`).bind(source, target),
    db.prepare(`UPDATE logs SET hiker_sub = ? WHERE hiker_sub = ?`).bind(target, source),
    // Rows with a unique (trip or photo, hiker) key are moved only where the
    // target has no matching row, then the leftovers are dropped.
    db.prepare(`UPDATE rsvps SET hiker_sub = ? WHERE hiker_sub = ? AND trip_id NOT IN (SELECT trip_id FROM rsvps WHERE hiker_sub = ?)`).bind(target, source, target),
    db.prepare(`DELETE FROM rsvps WHERE hiker_sub = ?`).bind(source),
    db.prepare(`UPDATE OR IGNORE hike_attendance SET hiker_sub = ? WHERE hiker_sub = ?`).bind(target, source),
    db.prepare(`DELETE FROM hike_attendance WHERE hiker_sub = ?`).bind(source),
    db.prepare(`UPDATE ascent_claims SET hiker_sub = ? WHERE hiker_sub = ? AND trip_id NOT IN (SELECT trip_id FROM ascent_claims WHERE hiker_sub = ?)`).bind(target, source, target),
    db.prepare(`DELETE FROM ascent_claims WHERE hiker_sub = ?`).bind(source),
    db.prepare(`UPDATE safety_alerts SET hiker_sub = ? WHERE hiker_sub = ? AND trip_id NOT IN (SELECT trip_id FROM safety_alerts WHERE hiker_sub = ?)`).bind(target, source, target),
    db.prepare(`DELETE FROM safety_alerts WHERE hiker_sub = ?`).bind(source),
    db.prepare(`UPDATE trip_photo_tags SET hiker_sub = ? WHERE hiker_sub = ? AND photo_id NOT IN (SELECT photo_id FROM trip_photo_tags WHERE hiker_sub = ?)`).bind(target, source, target),
    db.prepare(`DELETE FROM trip_photo_tags WHERE hiker_sub = ?`).bind(source),
    // Credits and ownership move across, so trails and hikes keep their author.
    db.prepare(`UPDATE trip_photos SET uploader_sub = ? WHERE uploader_sub = ?`).bind(target, source),
    db.prepare(`UPDATE gallery_photos SET created_by = ? WHERE created_by = ?`).bind(target, source),
    db.prepare(`UPDATE trips SET organizer_sub = ? WHERE organizer_sub = ?`).bind(target, source),
    db.prepare(`UPDATE trails SET created_by = ? WHERE created_by = ?`).bind(target, source),
    // Photo-hiding records are keyed by photo, so the survivor inherits the credit
    // instead of leaving a row that points at a deleted profile.
    db.prepare(`UPDATE hidden_gallery_photos SET hidden_by = ? WHERE hidden_by = ?`).bind(target, source),
    // Profile fields the survivor is missing are taken from the row going.
    db.prepare(
      `UPDATE hikers SET
         bio = COALESCE(bio, ?), home_base = COALESCE(home_base, ?), phone = COALESCE(phone, ?),
         mobile_number = COALESCE(mobile_number, ?), whatsapp_number = COALESCE(whatsapp_number, ?),
         emergency_name = COALESCE(emergency_name, ?), emergency_phone = COALESCE(emergency_phone, ?),
         emergency_relation = COALESCE(emergency_relation, ?), medical_notes = COALESCE(medical_notes, ?),
         allergies = COALESCE(allergies, ?), medications = COALESCE(medications, ?),
         blood_type = COALESCE(blood_type, ?), insurance_provider = COALESCE(insurance_provider, ?),
         insurance_policy = COALESCE(insurance_policy, ?), membership_number = COALESCE(membership_number, ?),
         fitness_notes = COALESCE(fitness_notes, ?), date_of_birth = COALESCE(date_of_birth, ?),
         email = COALESCE(email, ?), nationality = COALESCE(nationality, ?),
         avatar_key = COALESCE(avatar_key, ?), picture = COALESCE(picture, ?),
         registration_complete = MAX(registration_complete, ?),
         registered_at = COALESCE(registered_at, ?), updated_at = ?
       WHERE sub = ?`,
    ).bind(
      from.bio, from.home_base, from.phone, from.mobile_number, from.whatsapp_number, from.emergency_name, from.emergency_phone, from.emergency_relation,
      from.medical_notes, from.allergies, from.medications, from.blood_type, from.insurance_provider,
      from.insurance_policy, from.membership_number, from.fitness_notes, from.date_of_birth, from.email,
      from.nationality, from.avatar_key, from.picture, Number(from.registration_complete ?? 0),
      from.registered_at, Date.now(), target,
    ),
    db.prepare(`DELETE FROM hikers WHERE sub = ?`).bind(source),
  ])

  await recordAudit(db, {
    actor: c.get('user'),
    action: 'hiker.merge',
    targetType: 'hiker',
    targetId: source,
    targetLabel: String(from.name ?? source),
    details: { into: target, intoName: into.name, ...before, duplicateLogsSkipped: duplicates },
  })

  return c.json({
    ok: true,
    moved: { ...before, duplicateLogsSkipped: duplicates, logsKept: before.logs - duplicates },
    target: { sub: target, name: into.name },
  })
})

// ---------------------------------------------------------------------------
// Dangling rows – the tables carry no FOREIGN KEYs and every read path INNER
// JOINs hikers, so a row left behind by a deleted profile is invisible on the
// site but still counted in stats, photo credits and the community logbook
// queries. These routes let a master see and clear exactly those rows.
// ---------------------------------------------------------------------------

/** Rows whose hiker/sub column points at no profile. `clean` stays false for
 *  records that are history rather than orphans (hidden photos keep their
 *  hidden state; an organiser/creator is re-created by the seeder instead). */
const ORPHAN_TABLES = [
  { table: 'logs', column: 'hiker_sub', clean: true },
  { table: 'rsvps', column: 'hiker_sub', clean: true },
  { table: 'trip_photos', column: 'uploader_sub', clean: true },
  { table: 'trip_photo_tags', column: 'hiker_sub', clean: true },
  { table: 'gallery_photos', column: 'created_by', clean: true },
  { table: 'ascent_claims', column: 'hiker_sub', clean: true },
  { table: 'safety_alerts', column: 'hiker_sub', clean: true },
  { table: 'hidden_gallery_photos', column: 'hidden_by', clean: false },
  { table: 'trips', column: 'organizer_sub', clean: false },
  { table: 'trails', column: 'created_by', clean: false },
] as const

type OrphanGroup = { sub: string; rows: number }

async function orphanGroups(db: D1Database, table: string, column: string): Promise<OrphanGroup[]> {
  const rows = await db
    .prepare(
      `SELECT ${column} AS sub, COUNT(*) AS rows FROM ${table}
       WHERE ${column} IS NOT NULL AND ${column} NOT IN (SELECT sub FROM hikers)
       GROUP BY ${column} ORDER BY rows DESC LIMIT 50`,
    )
    .all<OrphanGroup>()
  return (rows.results ?? []).map((r) => ({ sub: r.sub, rows: Number(r.rows) }))
}

async function orphanReport(db: D1Database) {
  const tables: { table: string; column: string; clean: boolean; total: number; subs: OrphanGroup[] }[] = []
  for (const entry of ORPHAN_TABLES) {
    const subs = await orphanGroups(db, entry.table, entry.column)
    tables.push({ ...entry, total: subs.reduce((sum, s) => sum + s.rows, 0), subs })
  }
  return tables.filter((t) => t.total > 0)
}

adminManager.get('/orphans', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const tables = await orphanReport(c.get('db'))
  return c.json({
    ok: true,
    orphaned: tables.reduce((sum, t) => sum + t.total, 0),
    tables,
  })
})

adminManager.post('/orphans/clean', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const db = c.get('db')
  const before = await orphanReport(db)
  const cleaned: { table: string; column: string; rows: number }[] = []
  const files = new Set<string>()

  // Collect the stored objects before their rows disappear.
  const photoKeys = await db
    .prepare(
      `SELECT object_key FROM gallery_photos WHERE created_by NOT IN (SELECT sub FROM hikers)
       UNION SELECT object_key FROM trip_photos WHERE uploader_sub NOT IN (SELECT sub FROM hikers)`,
    )
    .all<{ object_key: string }>()
  for (const row of photoKeys.results ?? []) if (row.object_key) files.add(row.object_key)

  for (const entry of ORPHAN_TABLES) {
    if (!entry.clean) continue
    const result = await db
      .prepare(
        `DELETE FROM ${entry.table} WHERE ${entry.column} IS NOT NULL AND ${entry.column} NOT IN (SELECT sub FROM hikers)`,
      )
      .run()
    cleaned.push({ table: entry.table, column: entry.column, rows: Number(result.meta?.changes ?? 0) })
  }

  if (c.env.FILES) {
    for (const key of files) {
      try {
        await c.env.FILES.delete(key)
      } catch (error) {
        console.error('[admin] could not delete an orphaned file', key, error)
      }
    }
  }

  return c.json({
    ok: true,
    before: before.reduce((sum, t) => sum + t.total, 0),
    cleaned,
    filesDeleted: files.size,
    remaining: (await orphanReport(db)).filter((t) => t.clean),
  })
})