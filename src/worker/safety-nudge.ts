import { now } from './db'
import { sendEmail } from './email'
import type { Env } from './env'
import { whereAndWhen } from './notify'
import { missingEmergencyParts } from './safety'
import { sendWhatsAppTo } from './whatsapp'

/**
 * One safety reminder per hiker and hike, two days before it starts.
 *
 * The alert in safety.ts tells the organiser that someone on their hike has an
 * incomplete emergency contact; this tells the hiker themselves, while there is
 * still time to fill it in.
 *
 * Joining already requires registration, which enforces a phone number, an
 * emergency contact and medical notes — so those are almost never the gap. What
 * people skip is the optional half of the safety record: how the contact knows
 * them, blood type, allergies, medications and insurance. That is what this
 * asks for, worded as finishing the profile rather than repairing a required
 * field.
 *
 * This host has no cron trigger, so the check rides along with traffic like the
 * roster summary and the weekly digest: throttled per isolate, and a row per
 * hiker and hike in `safety_nudges` keeps anyone from being emailed twice.
 */
// Two days, not the roster summary's one: the hiker has to act on this, and the
// day before a hike is when nobody is sitting at a laptop filling in a form.
const LEAD_MS = 48 * 60 * 60 * 1000
const CHECK_INTERVAL_MS = 60 * 60 * 1000

export interface SafetyProfileFields {
  phone: string | null
  /** The mobile number, separate from WhatsApp; `phone` is the old fallback. */
  mobile_number?: string | null
  /** The WhatsApp number; `phone` remains the fallback for older rows. */
  whatsapp_number?: string | null
  emergency_name: string | null
  emergency_phone: string | null
  medical_notes: string | null
  emergency_relation: string | null
  allergies: string | null
  medications: string | null
  blood_type: string | null
  insurance_provider: string | null
  insurance_policy: string | null
}

const blank = (value: string | null | undefined) => !value || !value.trim()

/**
 * What is still blank, worded as the hiker sees it on Settings → Safety. The
 * mandatory fields are included because an older or admin-created row can lack
 * them, but the optional ones are the reason this reminder exists.
 */
export function missingSafetyParts(hiker: SafetyProfileFields): string[] {
  // The contact itself is judged by the one shared rule, then worded for the
  // hiker rather than for a leader.
  const contact = missingEmergencyParts(hiker)
  return [
    blank(hiker.mobile_number ?? hiker.phone) ? 'your mobile number' : null,
    blank(hiker.whatsapp_number ?? hiker.phone) ? 'your WhatsApp number' : null,
    contact.includes('name') ? 'emergency contact name' : null,
    contact.includes('phone number') ? 'emergency contact phone number' : null,
    blank(hiker.medical_notes) ? 'medical notes (write “None” if none apply)' : null,
    blank(hiker.emergency_relation) ? 'your relationship to your emergency contact' : null,
    blank(hiker.allergies) ? 'allergies' : null,
    blank(hiker.medications) ? 'current medications' : null,
    blank(hiker.blood_type) ? 'blood type' : null,
    // A provider with no policy number is still useful at a hospital, so this
    // only counts as blank when neither is there.
    blank(hiker.insurance_provider) && blank(hiker.insurance_policy) ? 'insurance details' : null,
  ].filter((part): part is string => Boolean(part))
}

export interface SafetyNudgeDetails {
  hikerName: string
  tripTitle: string
  meetAt: number
  timezone: string | null
  meetingPoint: string | null
  missing: string[]
  origin?: string
}

export type SafetyNudgeResult =
  | { sent: true; to: string }
  | {
      sent: false
      reason:
        | 'no-trip'
        | 'not-open'
        | 'already-started'
        | 'not-going'
        | 'no-hiker'
        | 'complete'
        | 'no-email'
        | 'already-sent'
        | 'not_configured'
        | 'failed'
    }

/** "a", "a and b", "a, b and c" — a plain list a person would write. */
function listPhrase(items: string[]): string {
  if (items.length <= 1) return items[0] ?? ''
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** Pure so the wording is testable without an email service. */
export function safetyNudgeMessage(details: SafetyNudgeDetails): { subject: string; text: string } {
  const settingsUrl = details.origin ? `${details.origin.replace(/\/$/, '')}/settings` : null
  return {
    subject: `Finish your safety profile for ${details.tripTitle}`,
    text: [
      `Hi ${details.hikerName},`,
      '',
      `You are going on "${details.tripTitle}", which starts ${whereAndWhen(details)}.`,
      '',
      `Your safety profile is nearly complete. Still blank: ${listPhrase(details.missing)}.`,
      '',
      'These are the details a hike leader would reach for if something happened on the trail. Filling them in takes a minute, and if one does not apply to you, write “None” so nobody has to ask.',
      ...(settingsUrl ? ['', `Finish it under Settings → Safety: ${settingsUrl}`] : []),
      '',
      'You are getting this because you are on the roster for this hike. It is sent once for the hike.',
    ].join('\n'),
  }
}

interface TripRow {
  title: string
  meet_at: number
  timezone: string | null
  meeting_point: string | null
  status: string
}

interface HikerRow extends SafetyProfileFields {
  name: string
  email: string | null
  whatsapp_opt_in: number
}

/**
 * Sends the reminder for one hiker and hike if it is due. The `safety_nudges`
 * row is reserved before the send and released if it fails, so a later request
 * retries instead of the hiker silently never hearing from us.
 */
export async function sendSafetyNudge(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string },
): Promise<SafetyNudgeResult> {
  const trip = await db
    .prepare(`SELECT title, meet_at, timezone, meeting_point, status FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<TripRow>()
  if (!trip) return { sent: false, reason: 'no-trip' }
  if (trip.status !== 'open') return { sent: false, reason: 'not-open' }
  if (Number(trip.meet_at) <= now()) return { sent: false, reason: 'already-started' }

  const rsvp = await db
    .prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = ?`)
    .bind(input.tripId, input.hikerSub)
    .first<{ status: string }>()
  if (!rsvp || (rsvp.status !== 'accepted' && rsvp.status !== 'checked_in')) {
    return { sent: false, reason: 'not-going' }
  }

  const hiker = await db
    .prepare(
      `SELECT name, email, phone, mobile_number, whatsapp_number, whatsapp_opt_in, emergency_name, emergency_phone, medical_notes,
              emergency_relation, allergies, medications, blood_type, insurance_provider, insurance_policy
       FROM hikers WHERE sub = ?`,
    )
    .bind(input.hikerSub)
    .first<HikerRow>()
  if (!hiker) return { sent: false, reason: 'no-hiker' }
  const missing = missingSafetyParts(hiker)
  if (!missing.length) return { sent: false, reason: 'complete' }

  // Prefer email, and fall back to WhatsApp when the member has no usable
  // address or the mail service is not configured. No channel at all is the
  // only case where the reminder is skipped.
  const email = hiker.email?.trim() || ''
  const phone = (hiker.whatsapp_number ?? hiker.phone)?.trim() || ''
  const useEmail = Boolean(email && env.RESEND_API_KEY)
  // WhatsApp is opt-in: Meta requires permission before a business messages a
  // person, and Sent only enforces opt-outs, not opt-ins. The reminder also
  // uses its own approved template rather than the admin alert one.
  const reminderTemplate = env.SENT_REMINDER_TEMPLATE_ID?.trim()
  const useWhatsApp = !useEmail && Boolean(phone && Number(hiker.whatsapp_opt_in) === 1 && env.SENT_API_KEY?.trim() && reminderTemplate)
  if (!useEmail && !useWhatsApp) {
    if (!email && !phone) return { sent: false, reason: 'no-email' }
    return { sent: false, reason: 'not_configured' }
  }
  const to = useEmail ? email : phone

  const reserved = await db
    .prepare(
      `INSERT INTO safety_nudges (trip_id, hiker_sub, sent_at) VALUES (?, ?, ?)
       ON CONFLICT(trip_id, hiker_sub) DO NOTHING`,
    )
    .bind(input.tripId, input.hikerSub, now())
    .run()
  if (Number(reserved.meta.changes ?? 0) === 0) return { sent: false, reason: 'already-sent' }

  const { subject, text } = safetyNudgeMessage({
    hikerName: hiker.name,
    tripTitle: trip.title,
    meetAt: Number(trip.meet_at),
    timezone: trip.timezone,
    meetingPoint: trip.meeting_point,
    missing,
    origin: env.APP_ORIGIN,
  })
  const result = useEmail
    ? await sendEmail(env, { to, subject, text })
    : await sendWhatsAppTo(env, to, `${subject}\n\n${text}`, reminderTemplate)
  if (!result.ok) {
    // Give the reminder back so a later request tries again.
    await db
      .prepare(`DELETE FROM safety_nudges WHERE trip_id = ? AND hiker_sub = ?`)
      .bind(input.tripId, input.hikerSub)
      .run()
      .catch((error) => console.error('[safety-nudge] could not release the reminder row', error))
    return { sent: false, reason: result.reason === 'not_configured' ? 'not_configured' : 'failed' }
  }
  return { sent: true, to }
}

// Isolates are short-lived, so this only keeps one request burst from each
// isolate hitting D1 for due reminders.
let lastCheckAt = 0

/** Called after an API request; never throws into the response. */
export async function maybeSendDueSafetyNudges(env: Env, db: D1Database): Promise<void> {
  if (!env.RESEND_API_KEY && !(env.SENT_API_KEY?.trim() && env.SENT_REMINDER_TEMPLATE_ID?.trim())) return
  const t = Date.now()
  if (t - lastCheckAt < CHECK_INTERVAL_MS) return
  lastCheckAt = t
  try {
    // Only people who are going, on a hike that is still ahead, and whose safety
    // record has something still blank — usually the optional half of it.
    const due = await db
      .prepare(
        `SELECT r.trip_id, r.hiker_sub
         FROM rsvps r
         JOIN trips t ON t.id = r.trip_id
         JOIN hikers h ON h.sub = r.hiker_sub
         WHERE r.status IN ('accepted', 'checked_in')
           AND t.status = 'open'
           AND t.meet_at > ? AND t.meet_at <= ?
           AND (
             COALESCE(TRIM(h.email), '') <> ''
             OR (
               COALESCE(TRIM(COALESCE(h.whatsapp_number, h.phone)), '') <> ''
               AND h.whatsapp_opt_in = 1
             )
           )
           AND (
             (COALESCE(TRIM(h.mobile_number), '') = '' AND COALESCE(TRIM(h.phone), '') = '')
             OR (COALESCE(TRIM(h.whatsapp_number), '') = '' AND COALESCE(TRIM(h.phone), '') = '')
             OR COALESCE(TRIM(h.emergency_name), '') = ''
             OR COALESCE(TRIM(h.emergency_phone), '') = ''
             OR COALESCE(TRIM(h.medical_notes), '') = ''
             OR COALESCE(TRIM(h.emergency_relation), '') = ''
             OR COALESCE(TRIM(h.allergies), '') = ''
             OR COALESCE(TRIM(h.medications), '') = ''
             OR COALESCE(TRIM(h.blood_type), '') = ''
             OR (
               COALESCE(TRIM(h.insurance_provider), '') = ''
               AND COALESCE(TRIM(h.insurance_policy), '') = ''
             )
           )
           AND NOT EXISTS (
             SELECT 1 FROM safety_nudges n WHERE n.trip_id = r.trip_id AND n.hiker_sub = r.hiker_sub
           )
         ORDER BY t.meet_at ASC LIMIT 25`,
      )
      .bind(t, t + LEAD_MS)
      .all<{ trip_id: string; hiker_sub: string }>()
    for (const row of due.results ?? []) {
      const result = await sendSafetyNudge(env, db, { tripId: row.trip_id, hikerSub: row.hiker_sub })
      if (result.sent) console.log('[safety-nudge] reminded a hiker to complete their safety profile', row.trip_id, row.hiker_sub)
    }
  } catch (error) {
    console.error('[safety-nudge] could not send a safety reminder', error)
    lastCheckAt = 0
  }
}
