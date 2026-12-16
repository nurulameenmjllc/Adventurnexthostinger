import { sendEmail } from './email'
import type { Env } from './env'
import { tripUrl, whenPhrase } from './notify'

/**
 * Safety alert to a hike leader: someone on their hike has no complete emergency
 * contact. Sent the first time the participant joins the hike or opens it,
 * because either is when the leader needs to know they cannot reach anyone for
 * that person. It never carries the contact details themselves, only which part
 * is missing.
 */
export interface SafetyAlertDetails {
  leaderName: string
  hikerName: string
  tripTitle: string
  tripId: string
  meetAt: number
  timezone: string | null
  missing: string[]
  origin?: string
}

export type SafetyAlertResult =
  | { sent: true; to: string }
  | {
      sent: false
      reason: 'complete' | 'no-hiker' | 'no-trip' | 'no-leader-email' | 'already-alerted' | 'not_configured' | 'failed'
    }

/** The parts of an emergency contact, as both the leader alert and the roster summary name them. */
export type EmergencyPart = 'name' | 'phone number'

type EmergencyFields = { emergency_name?: string | null; emergency_phone?: string | null }

/**
 * What is missing from an emergency contact, in the words the emails use. One
 * copy on purpose: the leader alert, the roster summary and the hiker reminder
 * must agree on what counts as an incomplete contact.
 */
export function missingEmergencyParts(hiker: EmergencyFields): EmergencyPart[] {
  return [
    hiker.emergency_name?.trim() ? null : 'name',
    hiker.emergency_phone?.trim() ? null : 'phone number',
  ].filter((part): part is EmergencyPart => part !== null)
}

/** Way a leader would describe what is missing, e.g. "name and phone number". */
function missingPhrase(missing: string[]): string {
  if (missing.length === 2) return 'name and phone number'
  return missing[0] ?? 'details'
}

/** Pure so the wording is testable without an email service. */
export function safetyAlertMessage(details: SafetyAlertDetails): { subject: string; text: string } {
  // Same wording as the RSVP emails: day and time in the hike's own zone.
  const when = whenPhrase(details.meetAt, details.timezone)
  const link = tripUrl(details.origin, details.tripId)
  return {
    subject: `Safety alert: ${details.hikerName} has no complete emergency contact`,
    text: [
      `Hi ${details.leaderName},`,
      '',
      `${details.hikerName} has joined "${details.tripTitle}" (${when}) and their emergency contact is incomplete: missing ${missingPhrase(details.missing)}.`,
      '',
      'A hike leader needs a name and a phone number for everyone on the hike. Ask them to add it under Settings → Safety, or add it yourself on their profile, before you set off.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
      '',
      'This alert is sent once per hike, the first time a participant joins or opens it without a complete emergency contact.',
    ].join('\n'),
  }
}

/**
 * Looks up the participant and the leader, then emails the leader if the
 * participant's emergency contact is incomplete. Called from the join route and
 * from opening a hike, so a failure here must never block either request.
 *
 * `safety_alerts` holds one row per participant and hike, so the same missing
 * contact cannot email the leader again on every visit. The row is reserved
 * before the send and released if the send fails, so a later visit can retry.
 */
export async function alertLeaderOfMissingEmergency(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string },
): Promise<SafetyAlertResult> {
  const trip = await db
    .prepare(`SELECT title, meet_at, timezone, organizer_sub FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<{ title: string; meet_at: number; timezone: string | null; organizer_sub: string }>()
  if (!trip) return { sent: false, reason: 'no-trip' }

  const hiker = await db
    .prepare(`SELECT name, emergency_name, emergency_phone FROM hikers WHERE sub = ?`)
    .bind(input.hikerSub)
    .first<{ name: string; emergency_name: string | null; emergency_phone: string | null }>()
  if (!hiker) return { sent: false, reason: 'no-hiker' }

  const missing = missingEmergencyParts(hiker)
  if (missing.length === 0) return { sent: false, reason: 'complete' }

  const leader = await db
    .prepare(`SELECT name, email FROM hikers WHERE sub = ?`)
    .bind(trip.organizer_sub)
    .first<{ name: string; email: string | null }>()
  const to = leader?.email?.trim()
  if (!to) return { sent: false, reason: 'no-leader-email' }

  const reserved = await db
    .prepare(
      `INSERT INTO safety_alerts (trip_id, hiker_sub, sent_at) VALUES (?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO NOTHING`,
    )
    .bind(input.tripId, input.hikerSub, Date.now())
    .run()
  if (Number(reserved.meta.changes ?? 0) === 0) return { sent: false, reason: 'already-alerted' }

  const { subject, text } = safetyAlertMessage({
    leaderName: leader?.name?.trim() || 'there',
    hikerName: hiker.name,
    tripTitle: trip.title,
    tripId: input.tripId,
    meetAt: Number(trip.meet_at),
    timezone: trip.timezone,
    missing,
    origin: env.APP_ORIGIN,
  })
  const result = await sendEmail(env, { to, subject, text })
  if (!result.ok) {
    // Give the alert back so the next visit to the hike tries again.
    await db
      .prepare(`DELETE FROM safety_alerts WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(input.tripId, input.hikerSub)
      .run()
      .catch((error) => console.error('[safety] could not release the alert row', error))
    return { sent: false, reason: result.reason }
  }
  return { sent: true, to }
}
