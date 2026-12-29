import { Hono } from 'hono'

import { masterGuard } from '../admin'
import type { AppContext } from '../env'

/**
 * Cleanup for the production attendance smoke check (scripts/attendance-smoke.mjs).
 *
 * The check creates one disposable member with the email
 * `attendance-smoke+<runId>@example.com` and one disposable hike whose title
 * carries the same run id. Only a master admin can call this route, and it
 * refuses to delete a member or hike that does not carry the run markers, so a
 * mistaken id can never wipe real data.
 */
export const smokeCleanup = new Hono<AppContext>()

const RUN_ID = /^[a-z0-9-]{8,64}$/
const MEMBER_EMAIL_PREFIX = 'attendance-smoke+'
const TRIP_TITLE_PREFIX = 'SMOKE TEST attendance flow '

/**
 * Turn the disposable hike over to its disposable member for the Hall award check.
 * Hall counts led hikes from the organiser, so the test member must own the
 * hike before the admin completes it and saves a completed closing.
 */
smokeCleanup.post('/smoke/hike-organizer', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const body = (await c.req.json().catch(() => ({}))) as {
    runId?: string
    tripId?: string
    memberSub?: string | null
  }
  const runId = typeof body.runId === 'string' ? body.runId.trim() : ''
  if (!RUN_ID.test(runId)) {
    return c.json({ error: 'invalid_run_id', message: 'Pass the run id from the smoke check.' }, 400)
  }
  const tripId = typeof body.tripId === 'string' ? body.tripId.trim() : ''
  if (!tripId) {
    return c.json({ error: 'trip_required', message: 'Pass the smoke hike id.' }, 400)
  }

  const db = c.get('db')
  const email = `${MEMBER_EMAIL_PREFIX}${runId}@example.com`
  const hikerRow = await db
    .prepare(`SELECT sub FROM hikers WHERE lower(trim(email)) = ?`)
    .bind(email)
    .first<{ sub: string }>()
  const credRow = await db
    .prepare(`SELECT sub FROM local_credentials WHERE lower(email) = ?`)
    .bind(email)
    .first<{ sub: string }>()
  const memberSub = hikerRow?.sub ?? credRow?.sub ?? null
  if (!memberSub) {
    return c.json({ error: 'member_missing', message: 'The smoke member does not exist yet.' }, 400)
  }
  if (body.memberSub && body.memberSub !== memberSub) {
    return c.json({ error: 'member_mismatch', message: 'That member does not belong to this smoke run.' }, 400)
  }

  const expectedTitle = `${TRIP_TITLE_PREFIX}${runId}`
  const trip = await db
    .prepare(`SELECT id, title FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<{ id: string; title: string }>()
  if (!trip) return c.json({ error: 'trip_not_found', message: 'The smoke hike does not exist.' }, 404)
  if (!trip.title.startsWith(expectedTitle)) {
    return c.json({ error: 'trip_mismatch', message: 'That hike does not belong to this smoke run.' }, 400)
  }

  await db
    .prepare(`UPDATE trips SET organizer_sub = ?, host_sub = ?, lead_sub = ?, updated_at = ? WHERE id = ?`)
    .bind(memberSub, memberSub, memberSub, Date.now(), tripId)
    .run()
  return c.json({ ok: true, tripId, organizerSub: memberSub })
})

smokeCleanup.post('/smoke/cleanup', async (c) => {
  const denied = masterGuard(c)
  if (denied) return denied

  const body = (await c.req.json().catch(() => ({}))) as {
    dryRun?: boolean
    runId?: string
    memberSub?: string | null
    tripId?: string | null
  }
  // The smoke script calls this before it changes anything, so a deployment
  // without this route fails safely instead of leaving test rows behind.
  if (body.dryRun === true) return c.json({ ok: true, dryRun: true })

  const runId = typeof body.runId === 'string' ? body.runId.trim() : ''
  if (!RUN_ID.test(runId)) {
    return c.json({ error: 'invalid_run_id', message: 'Pass the run id from the smoke check.' }, 400)
  }

  const db = c.get('db')
  const email = `${MEMBER_EMAIL_PREFIX}${runId}@example.com`
  const hikerRow = await db
    .prepare(`SELECT sub FROM hikers WHERE lower(trim(email)) = ?`)
    .bind(email)
    .first<{ sub: string }>()
  const credRow = await db
    .prepare(`SELECT sub FROM local_credentials WHERE lower(email) = ?`)
    .bind(email)
    .first<{ sub: string }>()
  const memberSub = hikerRow?.sub ?? credRow?.sub ?? null
  if (body.memberSub && memberSub && body.memberSub !== memberSub) {
    return c.json({ error: 'member_mismatch', message: 'That member does not belong to this smoke run.' }, 400)
  }

  const expectedTitle = `${TRIP_TITLE_PREFIX}${runId}`
  let tripId: string | null = null
  if (typeof body.tripId === 'string' && body.tripId.trim()) {
    const trip = await db
      .prepare(`SELECT id, title FROM trips WHERE id = ?`)
      .bind(body.tripId.trim())
      .first<{ id: string; title: string }>()
    if (trip) {
      if (!trip.title.startsWith(expectedTitle)) {
        return c.json({ error: 'trip_mismatch', message: 'That hike does not belong to this smoke run.' }, 400)
      }
      tripId = trip.id
    }
  }
  if (!tripId) {
    // Also find the hike if the script lost the create response before it
    // could save the id.
    const byTitle = await db
      .prepare(`SELECT id FROM trips WHERE title = ? LIMIT 1`)
      .bind(expectedTitle)
      .first<{ id: string }>()
    tripId = byTitle?.id ?? null
  }

  const statements: D1PreparedStatement[] = []
  const add = (sql: string, ...binds: unknown[]) => {
    statements.push(db.prepare(sql).bind(...binds))
  }

  // Notifications go first: removing a member's claims must not hide the
  // shared admin request notification from this cleanup.
  if (memberSub) {
    add(`DELETE FROM notifications WHERE recipient_sub = ?`, memberSub)
    add(
      `DELETE FROM notifications WHERE request_id IN (SELECT id FROM ascent_claims WHERE hiker_sub = ?)`,
      memberSub,
    )
  }
  if (tripId) {
    add(
      `DELETE FROM notifications WHERE request_id IN (SELECT id FROM ascent_claims WHERE trip_id = ?)`,
      tripId,
    )
  }
  const likeRun = `%${runId}%`
  add(
    `DELETE FROM notifications
     WHERE recipient_role = 'admin' AND (body LIKE ? OR title LIKE ? OR link LIKE ?)`,
    likeRun,
    likeRun,
    `%${memberSub ?? runId}%`,
  )

  if (memberSub) {
    add(`DELETE FROM ascent_claims WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM hike_attendance WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM trip_attendance_status WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM trip_attendance_changes WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM rsvps WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM logs WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM safety_alerts WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM safety_nudges WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM trip_photo_tags WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM waiver_acceptances WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM whatsapp_consent_events WHERE hiker_sub = ?`, memberSub)
    add(`DELETE FROM passport_achievements WHERE hiker_sub = ?`, memberSub)
    add(
      `DELETE FROM hall_events WHERE target_type = 'recognition' AND target_id IN (SELECT id FROM hall_recognitions WHERE member_sub = ?)`,
      memberSub,
    )
    add(`DELETE FROM hall_recognitions WHERE member_sub = ?`, memberSub)
    add(`DELETE FROM local_sessions WHERE sub = ?`, memberSub)
    add(`DELETE FROM password_reset_tokens WHERE sub = ?`, memberSub)
    add(`DELETE FROM local_credentials WHERE sub = ?`, memberSub)
  }

  if (tripId) {
    add(`DELETE FROM ascent_claims WHERE trip_id = ?`, tripId)
    add(`DELETE FROM hike_attendance WHERE trip_id = ?`, tripId)
    add(`DELETE FROM trip_attendance_status WHERE trip_id = ?`, tripId)
    add(`DELETE FROM trip_attendance_changes WHERE trip_id = ?`, tripId)
    add(`DELETE FROM rsvps WHERE trip_id = ?`, tripId)
    add(`DELETE FROM logs WHERE trip_id = ?`, tripId)
    add(`DELETE FROM hike_closings WHERE trip_id = ?`, tripId)
    add(`DELETE FROM junior_alternative_tokens WHERE trip_id = ?`, tripId)
    add(`DELETE FROM junior_alternative_consents WHERE trip_id = ?`, tripId)
    add(`DELETE FROM junior_alternative_supervision WHERE trip_id = ?`, tripId)
    add(`DELETE FROM trip_photos WHERE trip_id = ?`, tripId)
    add(`DELETE FROM trips WHERE id = ?`, tripId)
  }

  if (memberSub) add(`DELETE FROM hikers WHERE sub = ?`, memberSub)

  if (statements.length) await db.batch(statements)
  return c.json({ ok: true, dryRun: false, memberFound: Boolean(memberSub), tripFound: Boolean(tripId) })
})
