import { now } from './db'
import { sendEmail } from './email'
import type { Env } from './env'
import { tripUrl, whereAndWhen } from './notify'
import { missingEmergencyParts } from './safety'

/**
 * One roster summary per hike, to the organiser, in the day before it starts.
 *
 * Per-join organiser mail made an inbox out of a live roster, so the organiser
 * now gets a single message with the people going, anyone waiting, and who is
 * on the roster without a complete emergency contact. Dropouts close to the
 * hike are still reported straight away (see the leave route in routes/trips).
 *
 * This host has no cron trigger, so the check rides along with traffic like the
 * weekly digest does: throttled per isolate, and a row per hike in
 * `roster_summaries` keeps a hike from ever emailing its organiser twice.
 */
const LEAD_MS = 24 * 60 * 60 * 1000
const CHECK_INTERVAL_MS = 60 * 60 * 1000

export interface RosterAttendee {
  name: string
  missing: string[]
}

export interface RosterSummaryDetails {
  organiserName: string
  tripTitle: string
  tripId: string
  meetAt: number
  timezone: string | null
  meetingPoint: string | null
  capacity: number | null
  going: RosterAttendee[]
  waiting: string[]
  origin?: string
}

export type RosterResult =
  | { sent: true; to: string; going: number }
  | {
      sent: false
      reason:
        | 'no-trip'
        | 'not-open'
        | 'already-started'
        | 'no-organiser-email'
        | 'already-sent'
        | 'not_configured'
        | 'failed'
    }

/** Plain-text summary. Kept pure so the wording is testable without email. */
export function rosterSummaryMessage(details: RosterSummaryDetails): { subject: string; text: string } {
  const link = tripUrl(details.origin, details.tripId)
  const goingHead = details.capacity ? `Going (${details.going.length} of ${details.capacity})` : `Going (${details.going.length})`
  const missing = details.going.filter((attendee) => attendee.missing.length > 0)

  return {
    subject: `Roster for ${details.tripTitle}`,
    text: [
      `Hi ${details.organiserName},`,
      '',
      `"${details.tripTitle}" starts ${whereAndWhen(details)}.`,
      '',
      `${goingHead}:`,
      ...(details.going.length ? details.going.map((attendee) => `- ${attendee.name}`) : ['- nobody yet']),
      ...(details.waiting.length
        ? ['', `Waiting (${details.waiting.length}):`, ...details.waiting.map((name) => `- ${name}`)]
        : []),
      ...(missing.length
        ? [
            '',
            `Emergency contacts missing (${missing.length}):`,
            ...missing.map((attendee) => `- ${attendee.name}: missing ${attendee.missing.join(' and ')}`),
            '',
            'A leader needs a name and a phone number for everyone on the hike. Ask them to add it under Settings → Safety, or add it yourself on their profile, before you set off.',
          ]
        : ['', 'Everyone on the roster has a complete emergency contact.']),
      ...(link ? ['', `Open the hike: ${link}`] : []),
      '',
      'This is the one roster summary for this hike, sent in the day before it starts.',
    ].join('\n'),
  }
}

interface TripRow {
  title: string
  meet_at: number
  timezone: string | null
  meeting_point: string | null
  capacity: number | null
  organizer_sub: string
  status: string
}

interface AttendeeRow {
  name: string
  emergency_name: string | null
  emergency_phone: string | null
}

/**
 * Sends the summary for one hike if it is due. The `roster_summaries` row is
 * reserved before the send and released if it fails, so a later request retries.
 */
export async function sendRosterSummary(
  env: Env,
  db: D1Database,
  tripId: string,
): Promise<RosterResult> {
  const trip = await db
    .prepare(`SELECT title, meet_at, timezone, meeting_point, capacity, organizer_sub, status FROM trips WHERE id = ?`)
    .bind(tripId)
    .first<TripRow>()
  if (!trip) return { sent: false, reason: 'no-trip' }
  if (trip.status !== 'open') return { sent: false, reason: 'not-open' }
  if (Number(trip.meet_at) <= now()) return { sent: false, reason: 'already-started' }

  const organiser = await db
    .prepare(`SELECT name, email FROM hikers WHERE sub = ?`)
    .bind(trip.organizer_sub)
    .first<{ name: string; email: string | null }>()
  const to = organiser?.email?.trim()
  if (!to) return { sent: false, reason: 'no-organiser-email' }

  const goingRows = await db
    .prepare(
      `SELECT h.name, h.emergency_name, h.emergency_phone
       FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.status IN ('accepted', 'checked_in')
       ORDER BY r.created_at ASC`,
    )
    .bind(tripId)
    .all<AttendeeRow>()
  const waitingRows = await db
    .prepare(
      `SELECT h.name
       FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.status = 'waiting'
       ORDER BY r.created_at ASC`,
    )
    .bind(tripId)
    .all<{ name: string }>()

  const going = (goingRows.results ?? []).map((row) => ({ name: row.name, missing: missingEmergencyParts(row) }))
  const waiting = (waitingRows.results ?? []).map((row) => row.name)

  const reserved = await db
    .prepare(
      `INSERT INTO roster_summaries (trip_id, sent_at) VALUES (?, ?)
       ON CONFLICT(trip_id) DO NOTHING`,
    )
    .bind(tripId, now())
    .run()
  if (Number(reserved.meta.changes ?? 0) === 0) return { sent: false, reason: 'already-sent' }

  const { subject, text } = rosterSummaryMessage({
    organiserName: organiser?.name?.trim() || 'there',
    tripTitle: trip.title,
    tripId,
    meetAt: Number(trip.meet_at),
    timezone: trip.timezone,
    meetingPoint: trip.meeting_point,
    capacity: trip.capacity == null ? null : Number(trip.capacity),
    going,
    waiting,
    origin: env.APP_ORIGIN,
  })
  const result = await sendEmail(env, { to, subject, text })
  if (!result.ok) {
    // Give the hike back so a later request tries again.
    await db
      .prepare(`DELETE FROM roster_summaries WHERE trip_id = ?`)
      .bind(tripId)
      .run()
      .catch((error) => console.error('[roster] could not release the summary row', error))
    return { sent: false, reason: result.reason }
  }
  return { sent: true, to, going: going.length }
}

// Isolates are short-lived, so this only keeps one request burst from each
// isolate hitting D1 for due hikes.
let lastCheckAt = 0

/** Called after an API request; never throws into the response. */
export async function maybeSendDueRosterSummaries(env: Env, db: D1Database): Promise<void> {
  if (!env.RESEND_API_KEY) return
  const t = Date.now()
  if (t - lastCheckAt < CHECK_INTERVAL_MS) return
  lastCheckAt = t
  try {
    const due = await db
      .prepare(
        `SELECT t.id FROM trips t JOIN hikers h ON h.sub = t.organizer_sub
         WHERE t.status = 'open' AND t.meet_at > ? AND t.meet_at <= ?
           AND h.email IS NOT NULL AND TRIM(h.email) <> ''
           AND NOT EXISTS (SELECT 1 FROM roster_summaries s WHERE s.trip_id = t.id)
         ORDER BY t.meet_at ASC LIMIT 5`,
      )
      .bind(t, t + LEAD_MS)
      .all<{ id: string }>()
    for (const row of due.results ?? []) {
      const result = await sendRosterSummary(env, db, row.id)
      if (result.sent) console.log('[roster] sent the pre-hike roster summary', row.id, result.going)
    }
  } catch (error) {
    console.error('[roster] could not send a pre-hike roster summary', error)
    lastCheckAt = 0
  }
}
