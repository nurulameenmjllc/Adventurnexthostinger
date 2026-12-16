import { monthLabel } from '../../shared/photo-month'
import { Hono } from 'hono'

import { LEVEL_LABEL, type HikerLevel } from '../../shared/types'
import { isMasterAdmin, masterGuard } from '../admin'
import { recordAudit } from '../audit'
import { privateJson } from '../auth'
import { LOG_SELECT, NOT_SOCIAL_EVENT_LOG, TRAIL_SELECT, TRIP_SELECT, hikerStats, likeContains, mapHiker, mapHikerPublic, mapLog, mapStats, mapTrail, mapTrip, notGeneratedTripSql, notSocialEventSql, now } from '../db'
import { sendEmail } from '../email'
import { localAuthEnabled, newPasswordResetToken } from '../local-auth'
import { missingEmergencyReport } from '../digest'
import type { AppContext } from '../env'
import { badgesFor, nextBadge } from '../badges'
import { applyProfileUpdate, isMembershipNumberConflict, MEMBERSHIP_NUMBER_TAKEN, membershipNumberTaken, validateAndBuildProfile, type ProfileInput } from './me'
import { formatHikerName } from '../../shared/hiker-name'

export const hikers = new Hono<AppContext>()

hikers.get('/', async (c) => {
  const db = c.get('db')
  const q = (c.req.query('q') ?? '').trim()
  const like = likeContains(q)
  const rows = await db
    .prepare(`SELECT h.*,
        COUNT(l.id) AS hike_count,
        COALESCE(SUM(l.distance_km), 0) AS hike_km,
        COALESCE(SUM(l.elevation_m), 0) AS hike_elev,
        COALESCE(SUM(l.duration_min), 0) AS hike_min,
        COUNT(DISTINCT l.trail_id) AS trail_count,
        MAX(l.hiked_on) AS last_hike_on,
        (SELECT COUNT(*) FROM trips p WHERE p.organizer_sub = h.sub AND ${notSocialEventSql('p')} AND ${notGeneratedTripSql('p')}) AS hosted_count
       FROM hikers h LEFT JOIN logs l ON l.hiker_sub = h.sub AND ${NOT_SOCIAL_EVENT_LOG}
       WHERE h.name LIKE ? ESCAPE '\\' OR h.home_base LIKE ? ESCAPE '\\'
       GROUP BY h.sub
       ORDER BY hike_count DESC, h.name COLLATE NOCASE
       LIMIT 100`,
    )
    .bind(like, like)
    .all()
  return privateJson(c, {
    items: (rows.results as Record<string, unknown>[]).map((row) => ({ ...mapHikerPublic(row), stats: mapStats(row) })),
  })
})


hikers.get('/:sub', async (c) => {
  const db = c.get('db')
  const viewer = c.get('user').sub
  const sub = c.req.param('sub')
  const hikerRow = await db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(sub).first<Record<string, unknown>>()
  if (!hikerRow) return c.json({ error: 'Not found.' }, 404)
  const [stats, logRows, tripRows, trailRows, created] = await Promise.all([
    hikerStats(db, sub),
    db.prepare(`${LOG_SELECT} WHERE l.hiker_sub = ? ORDER BY l.hiked_on DESC LIMIT 200`).bind(sub).all(),
    db
      .prepare(`${TRIP_SELECT} WHERE p.meet_at >= ? AND p.status = 'open'
          AND (p.organizer_sub = ? OR EXISTS(SELECT 1 FROM rsvps r WHERE r.trip_id = p.id AND r.hiker_sub = ?))
         ORDER BY p.meet_at ASC LIMIT 8`,
      )
      .bind(viewer, viewer, now(), sub, sub)
      .all(),
    db.prepare(`${TRAIL_SELECT} WHERE t.created_by = ? ORDER BY t.created_at DESC LIMIT 12`).bind(now(), sub).all(),
    db.prepare(`SELECT COUNT(*) AS n FROM trails WHERE created_by = ?`).bind(sub).first<{ n: number }>(),
  ])
  const master = isMasterAdmin(c.env, c.get('user'))
  const canSeeConsent = viewer === sub || master
  // The version history, newest first. The hikers row carries the latest one;
  // this is what shows the admin that a member accepted an earlier wording too.
  const acceptanceRows = canSeeConsent
    ? (
        await db
          .prepare(
            `SELECT version, accepted_at, source FROM waiver_acceptances
             WHERE hiker_sub = ? ORDER BY accepted_at DESC LIMIT 10`,
          )
          .bind(sub)
          .all<{ version: string; accepted_at: number; source: string }>()
      ).results ?? []
    : []
  // Badges are earned from logbook stats, not stored on the row, so the profile
  // payload carries them; the profile header reads them from `hiker`.
  const trailsCreated = Number(created?.n ?? 0)
  const badges = badgesFor(stats, trailsCreated)
  // Photography recognition shows on the profile only when the member shares
  // posts publicly, or when they look at their own profile. It comes from
  // confirmed contest records.
  const pref = await db
    .prepare(`SELECT share_posts_publicly FROM story_member_prefs WHERE hiker_sub = ?`)
    .bind(sub)
    .first<{ share_posts_publicly: number }>()
  const showPhotography = viewer === sub || Number(pref?.share_posts_publicly ?? 0) === 1
  let photography = null
  if (showPhotography) {
    const wins = (
      await db
        .prepare(
          `SELECT c.month_key, e.title, e.caption, e.object_key, e.media_id, e.id AS entry_id
           FROM photo_contests c JOIN photo_contest_entries e ON e.id = c.winner_entry_id
           WHERE c.results_confirmed_at IS NOT NULL AND e.submitter_sub = ?
           ORDER BY c.month_key DESC LIMIT 12`,
        )
        .bind(sub)
        .all<Record<string, unknown>>()
    ).results ?? []
    const runnerUps = await db
      .prepare(
        `SELECT COUNT(*) AS n FROM photo_contests c
         WHERE c.results_confirmed_at IS NOT NULL
           AND (EXISTS (SELECT 1 FROM photo_contest_entries e WHERE e.id = c.runner_up_entry_id AND e.submitter_sub = ?)
             OR EXISTS (SELECT 1 FROM photo_contest_entries e WHERE e.id = c.third_entry_id AND e.submitter_sub = ?))`,
      )
      .bind(sub, sub)
      .first<{ n: number }>()
    photography = {
      wins: wins.length,
      runnerUps: Number(runnerUps?.n ?? 0),
      approved: stats.photoApproved,
      winningPhotos: wins.map((row) => ({
        monthKey: String(row.month_key),
        monthLabel: monthLabel(String(row.month_key)),
        title: (row.title as string | null) ?? (row.caption as string | null) ?? 'Winning photograph',
        src: row.object_key
          ? `/api/photo-month/file/${encodeURIComponent(String(row.entry_id))}`
          : `/api/gallery/file/${encodeURIComponent(String(row.media_id ?? ''))}`,
      })),
    }
  }
  return privateJson(c, {
    hiker: {
      ...(canSeeConsent ? mapHiker(hikerRow) : mapHikerPublic(hikerRow)),
      stats,
      badges,
      ...(canSeeConsent
        ? {
            undertakingAcceptances: acceptanceRows.map((row) => ({
              version: row.version,
              acceptedAt: Number(row.accepted_at),
              source: row.source,
            })),
          }
        : {}),
    },
    logs: (logRows.results as Record<string, unknown>[]).map(mapLog),
    upcoming: (tripRows.results as Record<string, unknown>[]).map(mapTrip),
    trails: (trailRows.results as Record<string, unknown>[]).map(mapTrail),
    badges,
    // The profile's badge summary bar shows this, so the closest badge is
    // worked out here where the trail-created count is known exactly.
    nextBadge: nextBadge(stats, trailsCreated),
    photography,
  })
})

// GET /api/admin/missing-emergency – list hikers missing emergency contact info
hikers.get('/admin/missing-emergency', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  // Same query as the weekly email, so the report and the digest always agree.
  return privateJson(c, { items: await missingEmergencyReport(c.get('db')) })
})

// GET /api/hikers/admin/missing-gender – members who have not set a gender, so
// the master admin knows whose manifest entry is blank. Master admin only.
hikers.get('/admin/missing-gender', async (c) => {
  const denied = masterGuard(c, false)
  if (denied) return denied
  const rows = await c
    .get('db')
    .prepare(
      `SELECT sub, name, home_base FROM hikers
       WHERE gender IS NULL OR TRIM(gender) NOT IN ('male', 'female')
       ORDER BY name COLLATE NOCASE`,
    )
    .all<Record<string, unknown>>()
  return privateJson(c, {
    items: (rows.results ?? []).map((row) => ({
      sub: String(row.sub),
      name: formatHikerName(String(row.name)),
      homeBase: (row.home_base as string | null) ?? null,
    })),
  })
})



async function loadHiker(db: D1Database, sub: string) {
  return db.prepare(`SELECT * FROM hikers WHERE sub = ?`).bind(sub).first<Record<string, unknown>>()
}

hikers.patch('/:sub', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const sub = c.req.param('sub')
  const existing = await loadHiker(db, sub)
  if (!existing) return c.json({ error: 'Not found.' }, 404)

  let input: ProfileInput
  try {
    input = await c.req.json<ProfileInput>()
  } catch {
    return c.json({ error: 'Invalid hiker data.' }, 400)
  }
  const submittedName = typeof input.name === 'string' ? formatHikerName(input.name.slice(0, 80)) : ''
  const displayName = submittedName || formatHikerName(existing.name as string)
  if (!displayName) return c.json({ error: 'The hiker needs a name.' }, 400)

  const built = validateAndBuildProfile(existing, input, displayName)
  if (built.error) return c.json({ error: built.error }, 400)
  const values = built.values!
  if (await membershipNumberTaken(db, sub, (values.membershipNumber as string | null) ?? null)) {
    return c.json({ error: MEMBERSHIP_NUMBER_TAKEN }, 400)
  }
  try {
    await applyProfileUpdate(db, sub, values)
  } catch (error) {
    if (isMembershipNumberConflict(error)) return c.json({ error: MEMBERSHIP_NUMBER_TAKEN }, 400)
    throw error
  }
  const row = await loadHiker(db, sub)
  // A leadership change gets its own audit entry, so the feed shows the rank it
  // landed on instead of another anonymous profile edit.
  const promoted = values.level !== existing.level
  await recordAudit(db, {
    actor: c.get('user'),
    action: promoted ? 'hiker.promote' : 'hiker.edit',
    targetType: 'hiker',
    targetId: sub,
    targetLabel: displayName,
    ...(promoted ? { details: { level: LEVEL_LABEL[values.level as HikerLevel] } } : {}),
  })
  return privateJson(c, { hiker: mapHiker(row as Record<string, unknown>) })
})

/** Delete a hiker and everything that belongs only to them. */
hikers.delete('/:sub', async (c) => {
  const user = c.get('user')
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const sub = c.req.param('sub')
  if (sub === user.sub) return c.json({ error: 'You cannot delete your own account here.' }, 400)
  const existing = await loadHiker(db, sub)
  if (!existing) return c.json({ error: 'Not found.' }, 404)

  // Collect the stored files before the rows go away.
  const keys = new Set<string>()
  if (existing.avatar_key) keys.add(existing.avatar_key as string)
  const photoKeys = await db
    .prepare(`SELECT object_key FROM trip_photos WHERE uploader_sub = ?
       UNION SELECT object_key FROM trip_photos WHERE trip_id IN (SELECT id FROM trips WHERE organizer_sub = ?)`,
    )
    .bind(sub, sub)
    .all<{ object_key: string }>()
  for (const row of photoKeys.results ?? []) keys.add(row.object_key)

  await db.batch([
    db.prepare(`DELETE FROM logs WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM rsvps WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM hike_attendance WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM trip_photos WHERE uploader_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM trip_photos WHERE trip_id IN (SELECT id FROM trips WHERE organizer_sub = ?)`).bind(sub),
    db.prepare(`DELETE FROM rsvps WHERE trip_id IN (SELECT id FROM trips WHERE organizer_sub = ?)`).bind(sub),
    db.prepare(`DELETE FROM hike_attendance WHERE trip_id IN (SELECT id FROM trips WHERE organizer_sub = ?)`).bind(sub),
    db.prepare(`DELETE FROM trips WHERE organizer_sub = ?`).bind(sub),
    db
      .prepare(`DELETE FROM trip_photos WHERE trip_id IN
           (SELECT id FROM trips WHERE trail_id IN (SELECT id FROM trails WHERE created_by = ?))`,
      )
      .bind(sub),
    db
      .prepare(`DELETE FROM rsvps WHERE trip_id IN
           (SELECT id FROM trips WHERE trail_id IN (SELECT id FROM trails WHERE created_by = ?))`,
      )
      .bind(sub),
    db
      .prepare(`DELETE FROM hike_attendance WHERE trip_id IN
           (SELECT id FROM trips WHERE trail_id IN (SELECT id FROM trails WHERE created_by = ?))`,
      )
      .bind(sub),
    db.prepare(`DELETE FROM trips WHERE trail_id IN (SELECT id FROM trails WHERE created_by = ?)`).bind(sub),
    db.prepare(`UPDATE logs SET trail_id = NULL WHERE trail_id IN (SELECT id FROM trails WHERE created_by = ?)`).bind(sub),
    db.prepare(`DELETE FROM trails WHERE created_by = ?`).bind(sub),
    db.prepare(`DELETE FROM waiver_acceptances WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM whatsapp_consent_events WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM ascent_claims WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM trip_photo_tags WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM safety_alerts WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM safety_nudges WHERE hiker_sub = ?`).bind(sub),
    db.prepare(`DELETE FROM local_credentials WHERE sub = ?`).bind(sub),
    db.prepare(`DELETE FROM hikers WHERE sub = ?`).bind(sub),
  ])

  if (c.env.FILES) {
    for (const key of keys) {
      try {
        await c.env.FILES.delete(key)
      } catch (error) {
        console.error('[hikers] could not delete stored file', key, error)
      }
    }
  }
  await recordAudit(db, {
    actor: c.get('user'),
    action: 'hiker.delete',
    targetType: 'hiker',
    targetId: sub,
    targetLabel: (existing.name as string | null) ?? sub,
  })
  return privateJson(c, { ok: true })
})

/**
 * Email the hiker a password-change request. On the live site sign-in runs
 * through Freebuff, so the mail explains where to change the password. On the
 * Hostinger copy (LOCAL_AUTH=on) the mail carries a real reset link instead.
 */
hikers.post('/:sub/password-request', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied
  const db = c.get('db')
  const sub = c.req.param('sub')
  const existing = await loadHiker(db, sub)
  if (!existing) return c.json({ error: 'Not found.' }, 404)
  const to = ((existing.email as string | null) ?? '').trim()
  if (!to) {
    return c.json(
      { error: 'missing_email', message: 'This hiker has no contact email yet. Add one before sending the request.' },
      400,
    )
  }
  const name = (existing.name as string | null) ?? 'hiker'
  const origin = c.env.APP_ORIGIN?.trim() || new URL(c.req.url).origin
  // Hostinger copy: a real one-hour reset link for this member's own account.
  // The credential row is created on first reset if this migrated member has
  // not set a local password yet, so the same link works after a data move.
  let resetLink = ''
  if (localAuthEnabled(c.env)) {
    const token = await newPasswordResetToken(db, sub, to)
    resetLink = `${origin}/reset-password?token=${token}`
  }
  const result = await sendEmail(c.env, {
    to,
    subject: 'Change your Adventur Next sign-in password',
    text: [
      `Hi ${name},`,
      '',
      'The Adventur Next community admin has asked you to change the password you use to sign in.',
      ...(resetLink
        ? [
            'Use this link within 1 hour to choose a new Adventur Next password:',
            resetLink,
          ]
        : [
            'This site signs members in with Freebuff, so there is no separate Adventur Next password:',
            'change the password on your Freebuff account (the same account you use here), then sign in again.',
          ]),
      '',
      `Site: ${origin}`,
      `Sign in: ${origin}/signin`,
      '',
      'If you did not expect this, reply to the admin before changing anything.',
    ].join('\n'),
  })
  if (!result.ok) {
    return c.json({ error: result.reason, message: result.message }, result.reason === 'not_configured' ? 503 : 502)
  }
  return privateJson(c, { ok: true, emailedTo: result.to })
})