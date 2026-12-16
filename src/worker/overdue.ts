import { masterEmails } from './admin'
import type { Env } from './env'
import { sendEmail } from './email'
import { createNotification } from './notifications-helper'
import { tripUrl, whenPhrase, whereAndWhen } from './notify'
import { missingEmergencyParts } from './safety'
import { sendMemberWhatsApp } from './whatsapp'

/**
 * End-of-hike check-in and overdue escalation.
 *
 * A hike is overdue when its end time has passed and the organiser has not
 * marked the group back safely. The alert goes to the organiser and every
 * master admin with the roster and the emergency contacts they would need.
 * `overdue_alerted_at` on the trip makes the first sweep the only one that
 * sends it, even when cron and traffic run at the same time.
 */

const DAY = 86_400_000
/** Do not resurrect the whole archive on the first deployment. */
export const OVERDUE_ALERT_WINDOW_DAYS = 7
const ALERT_LIMIT = 50
const TRAFFIC_SWEEP_MS = 30 * 60 * 1000

type OverdueTripRow = {
  id: string
  title: string
  organizer_sub: string
  meet_at: number
  overdue_ends_at: number
  timezone: string | null
  meeting_point: string | null
}

export type OverduePerson = {
  sub: string
  name: string
  phone: string | null
  /** The mobile number; falls back to `phone` on old records. */
  mobileNumber?: string | null
  /** The WhatsApp number; falls back to `phone` on old records. */
  whatsappNumber?: string | null
  email: string | null
  emergencyName: string | null
  emergencyPhone: string | null
  emergencyRelation: string | null
}

export type OverdueOrganizer = OverduePerson & {
  whatsappOptIn: number
}

export type OverdueDetails = {
  tripId: string
  title: string
  meetAt: number
  endsAt: number
  timezone: string | null
  meetingPoint: string | null
  organizer: OverdueOrganizer
  roster: OverduePerson[]
  origin?: string
}

function mapPerson(row: Record<string, unknown>): OverduePerson {
  return {
    sub: String(row.sub ?? ''),
    name: String(row.name ?? 'A hiker'),
    phone: (row.phone as string | null) ?? null,
    mobileNumber: ((row.mobile_number as string | null) ?? (row.phone as string | null) ?? null),
    whatsappNumber: ((row.whatsapp_number as string | null) ?? (row.phone as string | null) ?? null),
    email: (row.email as string | null) ?? null,
    emergencyName: (row.emergency_name as string | null) ?? null,
    emergencyPhone: (row.emergency_phone as string | null) ?? null,
    emergencyRelation: (row.emergency_relation as string | null) ?? null,
  }
}

/** The end time the overdue sweep uses, including the same fallback the list shows. */
const EFFECTIVE_ENDS_AT = `COALESCE(p.ends_at, p.meet_at + COALESCE(NULLIF(tr.duration_min, 0), 120) * 60000)`

function emergencyLine(person: OverduePerson): string {
  const name = person.emergencyName?.trim()
  const phone = person.emergencyPhone?.trim()
  const relation = person.emergencyRelation?.trim()
  const missing = missingEmergencyParts({
    emergency_name: person.emergencyName,
    emergency_phone: person.emergencyPhone,
  })
  const parts = [name, relation ? `(${relation})` : '', phone].filter(Boolean)
  if (!parts.length) return 'EMERGENCY CONTACT MISSING'
  return `emergency: ${parts.join(' ')}${missing.length ? ` — missing ${missing.join(' and ')}` : ''}`
}

/**
 * Pure so the alert wording is testable without email or WhatsApp providers.
 * The master-admin copy is separate so it does not greet a master by the
 * organiser's name.
 */
export function overdueMessage(
  details: OverdueDetails,
  audience: 'organiser' | 'master' = 'organiser',
): { subject: string; text: string } {
  const link = tripUrl(details.origin, details.tripId)
  const greeting = audience === 'master' ? 'Hi master admin,' : `Hi ${details.organizer.name},`
  const organiserContact = [
    details.organizer.mobileNumber ?? details.organizer.phone ? `Mobile: ${details.organizer.mobileNumber ?? details.organizer.phone}` : null,
    details.organizer.whatsappNumber ?? details.organizer.phone ? `WhatsApp: ${details.organizer.whatsappNumber ?? details.organizer.phone}` : null,
    details.organizer.email,
  ].filter(Boolean).join(' · ')
  return {
    subject: `OVERDUE: no check-in for ${details.title}`,
    text: [
      greeting,
      '',
      `"${details.title}" was due back at ${whenPhrase(details.endsAt, details.timezone)}. The organiser has not marked the group safely back.`,
      `Started ${whereAndWhen({ meetAt: details.meetAt, timezone: details.timezone, meetingPoint: details.meetingPoint })}.`,
      '',
      `Organiser: ${details.organizer.name}${organiserContact ? ` — ${organiserContact}` : ''}`,
      '',
      `Roster and emergency contacts (${details.roster.length}):`,
      ...details.roster.map((person) => {
        const mobile = (person.mobileNumber ?? person.phone)?.trim()
        const whatsapp = (person.whatsappNumber ?? person.phone)?.trim()
        const contact = [mobile ? `Mobile: ${mobile}` : null, whatsapp ? `WhatsApp: ${whatsapp}` : null].filter(Boolean).join(' · ')
        return `- ${person.name}${contact ? ` · ${contact}` : ''} — ${emergencyLine(person)}`
      }),
      '',
      'Call the organiser first. If you cannot reach them, use the emergency contacts above. If the group is safe, mark them back on the hike page so the alert stops.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

async function loadOrganizer(db: D1Database, sub: string): Promise<OverdueOrganizer | null> {
  const row = await db
    .prepare(
      `SELECT sub, name, phone, mobile_number, whatsapp_number, email, whatsapp_opt_in, emergency_name, emergency_phone, emergency_relation
       FROM hikers WHERE sub = ?`,
    )
    .bind(sub)
    .first<Record<string, unknown>>()
  if (!row) return null
  return { ...mapPerson(row), whatsappOptIn: Number(row.whatsapp_opt_in ?? 0) }
}

async function loadRoster(db: D1Database, tripId: string, organizer: OverdueOrganizer): Promise<OverduePerson[]> {
  const rows = await db
    .prepare(
      `SELECT h.sub, h.name, h.phone, h.mobile_number, h.whatsapp_number, h.email, h.emergency_name, h.emergency_phone, h.emergency_relation
       FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.status IN ('accepted', 'checked_in')
       ORDER BY r.created_at ASC`,
    )
    .bind(tripId)
    .all<Record<string, unknown>>()
  const roster = (rows.results ?? []).map(mapPerson)
  // The organiser is on the hike even without an RSVP row.
  if (!roster.some((person) => person.sub === organizer.sub)) roster.unshift(organizer)
  return roster
}

/** Turn a master-admin email into the sub their inbox is keyed by when possible. */
async function inboxSub(db: D1Database, email: string): Promise<string> {
  const row = await db
    .prepare(`SELECT sub FROM hikers WHERE lower(email) = ?`)
    .bind(email.toLowerCase())
    .first<{ sub: string }>()
  return row?.sub ?? email
}

async function alertOverdueTrip(env: Env, db: D1Database, row: OverdueTripRow, at: number): Promise<void> {
  // A deleted or incomplete organiser record must not silence the master-admin
  // escalation; the hike's organiser_sub is still enough to address the inbox.
  const organizer =
    (await loadOrganizer(db, row.organizer_sub)) ?? {
      sub: row.organizer_sub,
      name: 'Organiser',
      phone: null,
      email: null,
      emergencyName: null,
      emergencyPhone: null,
      emergencyRelation: null,
      whatsappOptIn: 0,
    }
  const roster = await loadRoster(db, row.id, organizer)
  const details: OverdueDetails = {
    tripId: row.id,
    title: row.title,
    meetAt: Number(row.meet_at),
    endsAt: Number(row.overdue_ends_at),
    timezone: row.timezone,
    meetingPoint: row.meeting_point,
    organizer,
    roster,
    origin: env.APP_ORIGIN,
  }

  // Claim the alert before sending: a concurrent cron and traffic sweep cannot
  // both email the roster, and marking the group safe wins the race.
  const claimed = await db
    .prepare(
      `UPDATE trips SET overdue_alerted_at = ?
       WHERE id = ? AND safe_at IS NULL AND overdue_alerted_at IS NULL`,
    )
    .bind(at, row.id)
    .run()
  if (Number(claimed.meta.changes ?? 0) === 0) return

  const organiserEmail = organizer.email?.trim().toLowerCase()
  const message = overdueMessage(details, 'organiser')
  let anySucceeded = false

  if (organiserEmail) {
    try {
      await sendEmail(env, { to: organiserEmail, subject: message.subject, text: message.text })
      anySucceeded = true
    } catch (error) {
      console.error(`[overdue] email to organiser ${organiserEmail} failed`, error)
    }
  }
  // WhatsApp is useful when the organiser is still out of signal range; it is
  // independent of whether an email address is on file.
  try {
    await sendMemberWhatsApp(
      env,
      { phone: organizer.whatsappNumber ?? organizer.phone, whatsappOptIn: organizer.whatsappOptIn },
      `${message.subject}\n\n${message.text}`
    )
    anySucceeded = true
  } catch (error) {
    console.error(`[overdue] WhatsApp to organiser failed`, error)
  }
  try {
    await createNotification(db, {
      recipientSub: organizer.sub,
      recipientRole: 'organiser',
      type: 'trip_overdue',
      title: `OVERDUE: ${row.title}`,
      body: `The hike was due back at ${whenPhrase(Number(row.overdue_ends_at), row.timezone)} and has not been marked safe. Open the hike for the roster and emergency contacts.`,
      link: `/schedule/${encodeURIComponent(row.id)}`,
    })
    anySucceeded = true
  } catch (error) {
    console.error(`[overdue] notification for organiser failed`, error)
  }

  const masters = Array.from(masterEmails(env)).filter((email) => email !== organiserEmail)
  if (masters.length) {
    const masterMessage = overdueMessage(details, 'master')
    try {
      await sendEmail(env, { to: masters, subject: masterMessage.subject, text: masterMessage.text })
      anySucceeded = true
    } catch (error) {
      console.error(`[overdue] email to masters failed`, error)
    }
  }
  const seen = new Set<string>([organizer.sub])
  for (const email of masters) {
    const sub = await inboxSub(db, email)
    if (seen.has(sub)) continue
    seen.add(sub)
    try {
      await createNotification(db, {
        recipientSub: sub,
        recipientRole: 'admin',
        type: 'trip_overdue',
        title: `OVERDUE: ${row.title}`,
        body: `The hike was due back at ${whenPhrase(Number(row.overdue_ends_at), row.timezone)}. The organiser and master admins have the roster and emergency contacts.`,
        link: `/schedule/${encodeURIComponent(row.id)}`,
      })
      anySucceeded = true
    } catch (error) {
      console.error(`[overdue] notification for master admin failed`, error)
    }
  }

  // If every delivery channel failed, reset the alert so the next sweep can retry.
  // If at least one channel succeeded, keep the alert marked so cron/traffic
  // do not re-send unnecessarily.
  if (!anySucceeded) {
    await db.prepare(`UPDATE trips SET overdue_alerted_at = NULL WHERE id = ?`).bind(row.id).run()
  }
}

/**
 * Check recent hikes whose end time has passed and that nobody marked safe.
 * One trip's failed send never stops the others, and the alert row is retried
 * only when the update itself failed — once claimed, it stays sent.
 */
export async function sweepOverdueTrips(env: Env, db: D1Database, at = Date.now()): Promise<void> {
  const rows = await db
    .prepare(
      `SELECT p.id, p.title, p.organizer_sub, p.meet_at, p.timezone, p.meeting_point,
              ${EFFECTIVE_ENDS_AT} AS overdue_ends_at
       FROM trips p LEFT JOIN trails tr ON tr.id = p.trail_id
       WHERE p.status = 'open' AND p.safe_at IS NULL AND p.overdue_alerted_at IS NULL
         AND ${EFFECTIVE_ENDS_AT} <= ? AND ${EFFECTIVE_ENDS_AT} > ?
       ORDER BY ${EFFECTIVE_ENDS_AT} ASC LIMIT ?`,
    )
    .bind(at, at - OVERDUE_ALERT_WINDOW_DAYS * DAY, ALERT_LIMIT)
    .all<OverdueTripRow>()
  for (const row of rows.results ?? []) {
    try {
      await alertOverdueTrip(env, db, row, at)
    } catch (error) {
      console.error(`[overdue] could not alert for ${row.id}`, error)
    }
  }
}

let lastTrafficSweep = 0

/** Traffic fallback for hosts whose cron trigger never fires. */
export async function maybeSweepOverdueTrips(env: Env, db: D1Database, at = Date.now()): Promise<void> {
  if (at - lastTrafficSweep < TRAFFIC_SWEEP_MS) return
  lastTrafficSweep = at
  await sweepOverdueTrips(env, db, at)
}
