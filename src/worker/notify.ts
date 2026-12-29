import { formatDmyDateTime } from '../shared/date'
import { sendEmail } from './email'
import type { Env } from './env'
import { adminRequestLink, collectAdminEmails, createNotification } from './notifications-helper'
import { sendMemberWhatsApp } from './whatsapp'

/**
 * RSVP notifications: a place on a hike is handed out and taken back all the
 * time, and nobody should have to watch the trip page to notice. Each event
 * sends one transactional email through the existing `sendEmail` plumbing.
 *
 * Everything here is best-effort — callers schedule it with `waitUntil` and a
 * failed send never changes the RSVP or fails the request.
 */

export interface RsvpNotice {
  /** Name of the hiker the notice is about. */
  hikerName: string
  tripTitle: string
  tripId: string
  meetAt: number
  timezone: string | null
  meetingPoint: string | null
  origin?: string
}

export type NotifyResult =
  | { sent: true; to: string }
  | {
      sent: false
      reason:
        | 'no-trip'
        | 'no-hiker'
        | 'no-email'
        | 'self'
        | 'no-achievement'
        | 'no-comment'
        | 'not-milestone'
        | 'not_configured'
        | 'failed'
    }

/**
 * The hike page on the site. Both the RSVP emails and the safety alert link
 * here, so a rename of the route only has to happen in one place.
 */
export function tripUrl(origin: string | undefined, tripId: string): string | null {
  if (!origin) return null
  return `${origin.replace(/\/$/, '')}/schedule/${encodeURIComponent(tripId)}`
}

/** The hike page path that claims a held waitlist place as soon as it opens. */
export function waitlistClaimPath(tripId: string): string {
  return `/schedule/${encodeURIComponent(tripId)}?claim=waitlist`
}

/** The absolute version used in the email and WhatsApp offer. */
export function waitlistClaimUrl(origin: string | undefined, tripId: string): string | null {
  const base = tripUrl(origin, tripId)
  return base ? `${base}?claim=waitlist` : null
}

/** "Tue, 24 Nov 06:42" in the hike's own zone, which is how the app shows it. */
export function whenPhrase(meetAt: number, timezone: string | null): string {
  const zone = timezone?.trim() || 'Asia/Dubai'
  try {
    // Throws on an unknown zone name; the shared helper then falls back locally.
    new Intl.DateTimeFormat('en-GB', { timeZone: zone }).format(new Date(meetAt))
    return formatDmyDateTime(meetAt, zone)
  } catch {
    // An invalid zone name must not lose the email: fall back to UTC in DD/MM/YYYY.
    return `${formatDmyDateTime(meetAt, 'UTC')} UTC`
  }
}

export function whereAndWhen(notice: Pick<RsvpNotice, 'meetAt' | 'timezone' | 'meetingPoint'>): string {
  const when = whenPhrase(notice.meetAt, notice.timezone)
  const place = notice.meetingPoint?.trim()
  return place ? `${when}, at ${place}` : when
}

/** To the hiker: the waitlist moved and a place is theirs. */
export function promotedMessage(notice: RsvpNotice): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  return {
    subject: `Good news! A place has become available: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `Good news! A place has become available and you have been automatically confirmed for "${notice.tripTitle}".`,
      '',
      whereAndWhen(notice),
      '',
      'If your plans have changed, leave the hike before the day so the next person on the waitlist gets the place.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/**
 * To the hiker: a place is free, but the waitlist does not wait forever. The
 * deadline is the whole point, so it is in both the subject line's body and the
 * in-app card.
 */
export function waitlistOfferMessage(notice: RsvpNotice & { expiresAt: number }): { subject: string; text: string } {
  const link = waitlistClaimUrl(notice.origin, notice.tripId)
  return {
    subject: `A place is open: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `A place opened up on "${notice.tripTitle}".`,
      '',
      `Claim it by ${whenPhrase(notice.expiresAt, notice.timezone)}. If you do not, it goes to the next person on the waitlist.`,
      '',
      whereAndWhen(notice),
      ...(link ? ['', `Claim your place now: ${link}`] : []),
    ].join('\n'),
  }
}

export function waitlistOfferNotification(notice: RsvpNotice & { expiresAt: number }): { title: string; body: string } {
  return {
    title: `A place is open: ${notice.tripTitle}`,
    body: `Claim it by ${whenPhrase(notice.expiresAt, notice.timezone)} or it goes to the next hiker. ${whereAndWhen(notice)}.`,
  }
}

/** To the hiker: the claim window passed and the place moved on. */
export function waitlistOfferExpiredMessage(notice: RsvpNotice): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  return {
    subject: `Waitlist offer expired: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `The place offered to you on "${notice.tripTitle}" was not claimed in time, so it has gone to the next person on the waitlist.`,
      '',
      whereAndWhen(notice),
      '',
      'If you still want to come, open the hike and join again.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

export function waitlistOfferExpiredNotification(notice: RsvpNotice): { title: string; body: string } {
  return {
    title: `Waitlist offer expired: ${notice.tripTitle}`,
    body: `The place was not claimed in time and has gone to the next hiker. Join again if you still want it.`,
  }
}

/** To the hiker: their place was taken back, and why it is no longer theirs. */
/**
 * To the hiker: their place is no longer theirs. Either an organiser took it
 * away, or they gave it up themselves — both deserve a record with the details.
 */
export function cancellationMessage(notice: RsvpNotice & { byOrganiser: boolean }): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  return {
    subject: notice.byOrganiser ? `Your place is cancelled: ${notice.tripTitle}` : `Cancellation confirmed: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      notice.byOrganiser
        ? `Your place on "${notice.tripTitle}" has been cancelled by the hike organiser.`
        : `Your place on "${notice.tripTitle}" is cancelled, as you asked.`,
      '',
      whereAndWhen(notice),
      '',
      notice.byOrganiser
        ? 'If you still want to come, open the hike and join again — you will be added to the waitlist if it is full.'
        : 'If you change your mind, open the hike and join again — you will be added to the waitlist if it is full.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/** To the hiker: the organiser has them on the roster for the day. */
export function checkedInMessage(notice: RsvpNotice): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  return {
    subject: `You are checked in: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `You are checked in for "${notice.tripTitle}". The organiser has you on the roster.`,
      '',
      whereAndWhen(notice),
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/**
 * To the organiser: someone dropped out close to the hike. Joins and waitlist
 * entries are not emailed at all — the pre-hike roster summary covers them.
 */
export function organiserMessage(notice: RsvpNotice): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  return {
    subject: `Dropout: ${notice.hikerName} left ${notice.tripTitle}`,
    text: [
      `${notice.hikerName} dropped out of "${notice.tripTitle}".`,
      '',
      whereAndWhen(notice),
      '',
      'The first hiker on the waitlist is offered the free place automatically.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/** One line of a change notice: what changed, and what it is now. */
export interface TripChangeLine {
  label: string
  value: string
}

/** What one broadcast to the roster did. One email per hiker, so the counts add up. */
export interface BroadcastResult {
  sent: number
  skipped: number
  failed: number
  reason?: 'no-trip' | 'not-open' | 'already-started' | 'no-changes' | 'not_configured'
}

/**
 * To everyone going: the organiser moved something that matters — the date,
 * the meeting point, the title, the notes. The change is spelled out rather
 * than just linking the page, because the hiker may have the plan in their
 * head already and must notice it is different.
 */
export function tripChangedMessage(
  notice: RsvpNotice & { changes: TripChangeLine[] },
): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  return {
    subject: `Hike updated: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `The organiser has changed "${notice.tripTitle}", which you are going on:`,
      '',
      ...notice.changes.map((change) => `- ${change.label}: ${change.value}`),
      '',
      `Where and when: ${whereAndWhen(notice)}.`,
      '',
      'If the new plan no longer works for you, leave the hike so the next person on the waitlist can take the place.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/**
 * To everyone going: the hike is off. There is no page left to link, so the
 * message has to carry the date and place by itself.
 */
export function tripCancelledMessage(notice: RsvpNotice): { subject: string; text: string } {
  return {
    subject: `Hike cancelled: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `"${notice.tripTitle}" on ${whereAndWhen(notice)} has been cancelled.`,
      '',
      'You are no longer going, so there is nothing to turn up for. The hike has been taken off the schedule.',
    ].join('\n'),
  }
}

interface TripRow {
  title: string
  meet_at: number
  timezone: string | null
  meeting_point: string | null
  organizer_sub: string
}

export interface RecipientRow {
  sub?: string
  name: string
  email: string | null
  phone?: string | null
  whatsapp_number?: string | null
  mobile_number?: string | null
  whatsapp_opt_in?: number | null
}

interface PersonRow {
  name: string
  email: string | null
  phone: string | null
  whatsapp_number: string | null
  whatsapp_opt_in: number
}

/** One trip lookup plus the two people involved, or null when the trip is gone. */
async function loadNotice(
  db: D1Database,
  input: { tripId: string; hikerSub: string },
): Promise<{ trip: TripRow; hiker: PersonRow; organiser: PersonRow | null } | null> {
  const trip = await db
    .prepare(`SELECT title, meet_at, timezone, meeting_point, organizer_sub FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<TripRow>()
  if (!trip) return null
  const hiker = await db
    .prepare(`SELECT name, email, phone, whatsapp_number, whatsapp_opt_in FROM hikers WHERE sub = ?`)
    .bind(input.hikerSub)
    .first<PersonRow>()
  if (!hiker) return null
  const organiser = await db
    .prepare(`SELECT name, email, phone, whatsapp_number, whatsapp_opt_in FROM hikers WHERE sub = ?`)
    .bind(trip.organizer_sub)
    .first<PersonRow>()
  return { trip, hiker, organiser }
}

function toNotice(trip: TripRow, hiker: PersonRow, tripId: string, origin: string | undefined): RsvpNotice {
  return {
    hikerName: hiker.name,
    tripTitle: trip.title,
    tripId,
    meetAt: Number(trip.meet_at),
    timezone: trip.timezone,
    meetingPoint: trip.meeting_point,
    origin,
  }
}

async function deliver(env: Env, to: string, message: { subject: string; text: string }): Promise<NotifyResult> {
  const result = await sendEmail(env, { to, subject: message.subject, text: message.text })
  return result.ok ? { sent: true, to: result.to } : { sent: false, reason: result.reason }
}

/** Event notices carry the same words on email and WhatsApp. */
function whatsAppEventText(message: { subject: string; text: string }): string {
  return `${message.subject}\n\n${message.text}`
}

/**
 * Email and opted-in WhatsApp are independent channels. A member with no email
 * address can still get the notice on WhatsApp, and a failed email does not
 * suppress the WhatsApp copy.
 */
async function deliverToHiker(
  env: Env,
  hiker: PersonRow,
  message: { subject: string; text: string },
): Promise<NotifyResult> {
  const to = hiker.email?.trim() ?? ''
  const email = to ? await sendEmail(env, { to, subject: message.subject, text: message.text }) : null
  const whatsappPhone = hiker.whatsapp_number?.trim() || hiker.phone?.trim() || null
  const whatsapp = await sendMemberWhatsApp(
    env,
    { phone: whatsappPhone, whatsappOptIn: Number(hiker.whatsapp_opt_in) === 1 },
    whatsAppEventText(message),
  )
  if (email?.ok) return { sent: true, to: email.to }
  if (whatsapp.ok) return { sent: true, to: whatsappPhone ?? '' }
  if (!to) return { sent: false, reason: 'no-email' }
  return { sent: false, reason: email?.reason ?? 'no-email' }
}

/** The waitlist moved: tell the hiker their place is confirmed. */
export async function notifyPromoted(env: Env, db: D1Database, input: { tripId: string; hikerSub: string }): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const notice = toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)
  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'hiker',
    type: 'waitlist_promoted',
    title: `Good news! A place has become available and you have been automatically confirmed for ${loaded.trip.title}.`,
    body: `Good news! A place has become available and you have been automatically confirmed for ${loaded.trip.title}. ${whereAndWhen(notice)}.`,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
  return deliverToHiker(env, loaded.hiker, promotedMessage(notice))
}

/** A place is free for a limited time: in-app and email, with the claim deadline. */
export async function notifyWaitlistOffer(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string; expiresAt: number },
): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const notice = {
    ...toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN),
    expiresAt: input.expiresAt,
  }
  const inApp = waitlistOfferNotification(notice)
  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'hiker',
    type: 'waitlist_offer',
    title: inApp.title,
    body: inApp.body,
    link: waitlistClaimPath(input.tripId),
  })
  return deliverToHiker(env, loaded.hiker, waitlistOfferMessage(notice))
}

/** The claim window passed: tell the hiker the place went to the next person. */
export async function notifyWaitlistOfferExpired(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string },
): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const notice = toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)
  const inApp = waitlistOfferExpiredNotification(notice)
  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'hiker',
    type: 'waitlist_offer_expired',
    title: inApp.title,
    body: inApp.body,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
  return deliverToHiker(env, loaded.hiker, waitlistOfferExpiredMessage(notice))
}

/** Their place was taken back (not by them): tell the hiker. */
export async function notifyCancelled(env: Env, db: D1Database, input: { tripId: string; hikerSub: string }): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const notice = toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)
  const message = cancellationMessage({ ...notice, byOrganiser: true })
  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'hiker',
    type: 'place_cancelled',
    title: message.subject,
    body: `Your place was cancelled by the hike organiser. ${whereAndWhen(notice)}.`,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
  return deliverToHiker(env, loaded.hiker, message)
}

/** They dropped out themselves: confirm it, with the details of the hike they left. */
export async function notifyLeft(env: Env, db: D1Database, input: { tripId: string; hikerSub: string }): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const notice = toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)
  const message = cancellationMessage({ ...notice, byOrganiser: false })
  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'hiker',
    type: 'place_cancelled',
    title: message.subject,
    body: `Your place is cancelled, as you asked. ${whereAndWhen(notice)}.`,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
  return deliverToHiker(env, loaded.hiker, message)
}

/** The organiser marked them present: confirm it so the roster on the phone matches. */
export async function notifyCheckedIn(env: Env, db: D1Database, input: { tripId: string; hikerSub: string }): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const to = loaded.hiker.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(env, to, checkedInMessage(toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)))
}

/**
 * To the hiker: the organiser answered their request to join. Approving a hike
 * that is already full puts them on the waitlist, which is its own answer.
 */
export function joinDecisionMessage(
  notice: RsvpNotice & { status: 'accepted' | 'waiting' | 'rejected' },
): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  if (notice.status === 'rejected') {
    return {
      subject: `Request declined: ${notice.tripTitle}`,
      text: [
        `Hi ${notice.hikerName},`,
        '',
        `The organiser of "${notice.tripTitle}" declined your request to join.`,
        '',
        whereAndWhen(notice),
        '',
        'There are other hikes on the schedule if you would like to find another one.',
        ...(link ? ['', `Open the hike: ${link}`] : []),
      ].join('\n'),
    }
  }
  if (notice.status === 'waiting') {
    return {
      subject: `Request approved, you are on the waitlist: ${notice.tripTitle}`,
      text: [
        `Hi ${notice.hikerName},`,
        '',
        `The organiser approved your request to join "${notice.tripTitle}", but the hike is full, so you are on the waitlist.`,
        '',
        whereAndWhen(notice),
        '',
        'We will let you know by email or WhatsApp if a place opens up.',
        ...(link ? ['', `Open the hike: ${link}`] : []),
      ].join('\n'),
    }
  }
  return {
    subject: `You are in: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `The organiser approved your request to join "${notice.tripTitle}" — you are on the hike.`,
      '',
      whereAndWhen(notice),
      '',
      'If your plans change, leave the hike before the day so the next person on the waitlist gets the place.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/** The in-app version of a join decision, short enough for the bell panel. */
export function joinDecisionNotification(
  notice: RsvpNotice & { status: 'accepted' | 'waiting' | 'rejected' },
): { title: string; body: string } {
  if (notice.status === 'rejected') {
    return {
      title: `Join request declined: ${notice.tripTitle}`,
      body: `The organiser declined your request to join. ${whereAndWhen(notice)}.`,
    }
  }
  if (notice.status === 'waiting') {
    return {
      title: `You are on the waitlist: ${notice.tripTitle}`,
      body: `The organiser approved your request, but the hike is full. ${whereAndWhen(notice)}.`,
    }
  }
  return {
    title: `Join request approved: ${notice.tripTitle}`,
    body: `You are going. ${whereAndWhen(notice)}.`,
  }
}

/** One decision: an in-app notification for the hiker and one email. */
export async function notifyJoinDecision(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string; status: 'accepted' | 'waiting' | 'rejected' },
): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  const notice = toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)
  const decision = { ...notice, status: input.status }
  const inApp = joinDecisionNotification(decision)
  // The in-app record does not depend on an email address being on file.
  await createNotification(db, {
    recipientSub: input.hikerSub,
    recipientRole: 'hiker',
    type: 'join_decision',
    title: inApp.title,
    body: inApp.body,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
  const to = loaded.hiker.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(env, to, joinDecisionMessage(decision))
}

/** Admin email for a new attendance verification request. */
export function attendanceRequestAdminMessage(notice: {
  memberName: string
  tripTitle: string
  requestId: string
  origin?: string
}): { subject: string; text: string } {
  const path = adminRequestLink('attendance_verification', notice.requestId)
  const link = notice.origin ? `${notice.origin.replace(/\/$/, '')}${path}` : null
  return {
    subject: `New attendance verification request: ${notice.tripTitle}`,
    text: [
      `${notice.memberName} asked to verify attendance for "${notice.tripTitle}".`,
      '',
      'Open the Admin Requests centre to review the request.',
      ...(link ? ['', `Review the request: ${link}`] : []),
    ].join('\n'),
  }
}

/** Member email for an approved or rejected attendance verification request. */
export function attendanceDecisionMessage(notice: {
  hikerName: string
  tripTitle: string
  tripId: string
  approved: boolean
  reason?: string | null
  origin?: string
}): { subject: string; text: string } {
  const link = tripUrl(notice.origin, notice.tripId)
  const reason = typeof notice.reason === 'string' ? notice.reason.trim().slice(0, 500) : ''
  if (notice.approved) {
    return {
      subject: `Attendance verified: ${notice.tripTitle}`,
      text: [
        `Hi ${notice.hikerName},`,
        '',
        `Your attendance for "${notice.tripTitle}" has been verified.`,
        ...(link ? ['', `Open the hike: ${link}`] : []),
      ].join('\n'),
    }
  }
  return {
    subject: `Attendance not verified: ${notice.tripTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `Your attendance request for "${notice.tripTitle}" was not approved.`,
      ...(reason ? ['', `Reason: ${reason}`] : []),
      '',
      'If you were on this hike, you can open the hike and ask again.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

export interface AdminEmailResult {
  sent: number
  failed: number
  reason?: 'no-trip' | 'no-hiker' | 'no-admins' | 'not_configured' | 'failed'
}

/**
 * Email every admin and master admin about a new attendance verification
 * request. Best-effort: one bad address does not stop the rest, and a failed
 * send never fails the member's request.
 */
export async function notifyAdminsAttendanceRequest(
  env: Env,
  db: D1Database,
  input: { requestId: string; tripId: string; hikerSub: string; origin?: string },
): Promise<AdminEmailResult> {
  try {
    const trip = await db
      .prepare(`SELECT title FROM trips WHERE id = ?`)
      .bind(input.tripId)
      .first<{ title: string }>()
    if (!trip) return { sent: 0, failed: 0, reason: 'no-trip' }
    const hiker = await db
      .prepare(`SELECT name FROM hikers WHERE sub = ?`)
      .bind(input.hikerSub)
      .first<{ name: string }>()
    if (!hiker) return { sent: 0, failed: 0, reason: 'no-hiker' }
    const emails = await collectAdminEmails(db, env)
    if (!emails.length) return { sent: 0, failed: 0, reason: 'no-admins' }
    if (!env.RESEND_API_KEY?.trim()) return { sent: 0, failed: 0, reason: 'not_configured' }
    const message = attendanceRequestAdminMessage({
      memberName: hiker.name,
      tripTitle: trip.title,
      requestId: input.requestId,
      origin: input.origin ?? env.APP_ORIGIN,
    })
    let sent = 0
    let failed = 0
    for (const to of emails) {
      const result = await sendEmail(env, { to, ...message })
      if (result.ok) sent++
      else failed++
    }
    if (failed) console.error('[notify] some admin attendance emails failed', { sent, failed })
    return { sent, failed, ...(sent === 0 && failed > 0 ? { reason: 'failed' as const } : {}) }
  } catch (error) {
    console.error('[notify] admin attendance notification failed', error)
    return { sent: 0, failed: 0, reason: 'failed' }
  }
}

/** Email the member when an admin approves or rejects their attendance request. */
export async function notifyMemberAttendanceDecision(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string; approved: boolean; reason?: string | null; origin?: string },
): Promise<NotifyResult> {
  try {
    const trip = await db
      .prepare(`SELECT title FROM trips WHERE id = ?`)
      .bind(input.tripId)
      .first<{ title: string }>()
    if (!trip) return { sent: false, reason: 'no-trip' }
    const hiker = await db
      .prepare(`SELECT name, email FROM hikers WHERE sub = ?`)
      .bind(input.hikerSub)
      .first<{ name: string; email: string | null }>()
    if (!hiker) return { sent: false, reason: 'no-hiker' }
    const to = hiker.email?.trim()
    if (!to) return { sent: false, reason: 'no-email' }
    return deliver(
      env,
      to,
      attendanceDecisionMessage({
        hikerName: hiker.name,
        tripTitle: trip.title,
        tripId: input.tripId,
        approved: input.approved,
        reason: input.reason,
        origin: input.origin ?? env.APP_ORIGIN,
      }),
    )
  } catch (error) {
    console.error('[notify] member attendance notification failed', error)
    return { sent: false, reason: 'failed' }
  }
}

/** Everyone holding a place: accepted and checked in, in join order. */
export async function acceptedRecipients(db: D1Database, tripId: string): Promise<RecipientRow[]> {
  const rows = await db
    .prepare(
      `SELECT r.hiker_sub AS sub, h.name, h.email, h.phone, h.whatsapp_number, h.mobile_number, h.whatsapp_opt_in
       FROM rsvps r JOIN hikers h ON h.sub = r.hiker_sub
       WHERE r.trip_id = ? AND r.status IN ('accepted', 'checked_in')
       ORDER BY r.created_at ASC`,
    )
    .bind(tripId)
    .all<RecipientRow>()
  return rows.results ?? []
}

/**
 * One email each, so the greeting is personal and one bad address does not sink
 * the rest. A broadcast is a handful to a few dozen messages, which is well
 * inside what the provider takes one at a time.
 */
async function sendToEach(
  env: Env,
  recipients: RecipientRow[],
  build: (hikerName: string) => { subject: string; text: string },
  after?: (person: RecipientRow, message: { subject: string; text: string }) => Promise<void>,
): Promise<BroadcastResult> {
  let sent = 0
  let skipped = 0
  let failed = 0
  for (const person of recipients) {
    const message = build(person.name)
    if (after) {
      try {
        await after(person, message)
      } catch (error) {
        // The inbox row and WhatsApp copy are best-effort; the email still goes.
        console.error('[notify] event side notification failed', error)
      }
    }
    const to = person.email?.trim()
    if (!to) {
      skipped++
      continue
    }
    const result = await sendEmail(env, { to, ...message })
    if (result.ok) sent++
    else failed++
  }
  if (failed) console.error('[notify] some broadcast emails failed', { sent, failed })
  return { sent, skipped, failed }
}

/**
 * Tells everyone going that the hike changed. Called after the edit is saved,
 * so the trip is read back as it now stands; a hike that already started or is
 * no longer open is not news worth emailing.
 */
export async function broadcastTripChanged(
  env: Env,
  db: D1Database,
  input: { tripId: string; changes: TripChangeLine[] },
): Promise<BroadcastResult> {
  if (!input.changes.length) return { sent: 0, skipped: 0, failed: 0, reason: 'no-changes' }
  const trip = await db
    .prepare(`SELECT title, meet_at, timezone, meeting_point, status FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<{ title: string; meet_at: number; timezone: string | null; meeting_point: string | null; status: string }>()
  if (!trip) return { sent: 0, skipped: 0, failed: 0, reason: 'no-trip' }
  if (trip.status !== 'open') return { sent: 0, skipped: 0, failed: 0, reason: 'not-open' }
  if (Number(trip.meet_at) <= Date.now()) return { sent: 0, skipped: 0, failed: 0, reason: 'already-started' }
  const recipients = await acceptedRecipients(db, input.tripId)
  const notice = {
    tripTitle: trip.title,
    tripId: input.tripId,
    meetAt: Number(trip.meet_at),
    timezone: trip.timezone,
    meetingPoint: trip.meeting_point,
    origin: env.APP_ORIGIN,
  }
  const result = await sendToEach(
    env,
    recipients,
    (hikerName) => tripChangedMessage({ ...notice, hikerName, changes: input.changes }),
    async (person, message) => {
      await createNotification(db, {
        recipientSub: person.sub ?? person.email ?? '',
        recipientRole: 'hiker',
        type: 'trip_changed',
        title: message.subject,
        body: `What changed: ${input.changes.map((change) => `${change.label}: ${change.value}`).join('; ')}. Where and when: ${whereAndWhen(notice)}.`,
        link: `/schedule/${encodeURIComponent(input.tripId)}`,
      })
      await sendMemberWhatsApp(
        env,
        { phone: person.whatsapp_number ?? person.phone ?? null, whatsappOptIn: Number(person.whatsapp_opt_in) === 1 },
        whatsAppEventText(message),
      )
    },
  )
  console.log('[notify] broadcast the hike changes', input.tripId, result.sent)
  return result
}

/**
 * Tells everyone going that the hike is cancelled. The trip row (and its RSVPs)
 * is deleted before this runs, so the details and the roster are passed in.
 */
export async function broadcastTripCancelled(
  env: Env,
  db: D1Database,
  input: {
    tripId: string
    tripTitle: string
    meetAt: number
    timezone: string | null
    meetingPoint: string | null
    recipients: RecipientRow[]
  },
): Promise<BroadcastResult> {
  const notice = {
    tripTitle: input.tripTitle,
    tripId: input.tripId,
    meetAt: input.meetAt,
    timezone: input.timezone,
    meetingPoint: input.meetingPoint,
    origin: env.APP_ORIGIN,
  }
  const result = await sendToEach(
    env,
    input.recipients,
    (hikerName) => tripCancelledMessage({ ...notice, hikerName }),
    async (person, message) => {
      await createNotification(db, {
        recipientSub: person.sub ?? person.email ?? '',
        recipientRole: 'hiker',
        type: 'trip_cancelled',
        title: message.subject,
        body: `"${input.tripTitle}" on ${whereAndWhen(input)} has been cancelled.`,
        link: '/schedule',
      })
      await sendMemberWhatsApp(
        env,
        { phone: person.whatsapp_number ?? person.phone ?? null, whatsappOptIn: Number(person.whatsapp_opt_in) === 1 },
        whatsAppEventText(message),
      )
    },
  )
  console.log('[notify] broadcast the cancelled hike', input.tripId, result.sent)
  return result
}

/** The organiser hears about a dropout close to the hike. */
export async function notifyOrganiser(
  env: Env,
  db: D1Database,
  input: { tripId: string; hikerSub: string },
): Promise<NotifyResult> {
  const loaded = await loadNotice(db, input)
  if (!loaded) return { sent: false, reason: 'no-trip' }
  // A hiker cannot organise and join the same hike, but a promoted admin acting
  // as both would otherwise email themselves.
  if (loaded.trip.organizer_sub === input.hikerSub) return { sent: false, reason: 'self' }
  const to = loaded.organiser?.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(env, to, organiserMessage(toNotice(loaded.trip, loaded.hiker, input.tripId, env.APP_ORIGIN)))
}

/**
 * Words for the closing follow-up reminder. The organiser writes the action in
 * the closing checklist. This reminder puts that same text back in front of
 * them after the hike, so the action is not forgotten.
 */
export function closingFollowUpMessage(input: {
  organiserName: string
  tripTitle: string
  tripId: string
  followUpNotes: string
  origin?: string
}): { subject: string; text: string } {
  const link = tripUrl(input.origin, input.tripId)
  return {
    subject: `Follow-up still needed: ${input.tripTitle}`,
    text: [
      `Hi ${input.organiserName},`,
      '',
      `You saved the closing checklist for "${input.tripTitle}" with a follow-up action still needed:`,
      '',
      input.followUpNotes,
      '',
      'Please do this action after the hike. When the action is done, open the hike and save the closing checklist again without the follow-up action.',
      ...(link ? ['', `Open the hike: ${link}`] : []),
    ].join('\n'),
  }
}

/**
 * Remind the organiser about a follow-up action saved in the closing checklist.
 * The reminder always goes to the organiser. It does not matter who saved the
 * checklist. Callers schedule this with waitUntil, so a failed send never fails
 * the save.
 */
export async function notifyClosingFollowUp(
  env: Env,
  db: D1Database,
  input: { tripId: string; followUpNotes: string },
): Promise<NotifyResult> {
  const trip = await db
    .prepare(`SELECT title, organizer_sub FROM trips WHERE id = ?`)
    .bind(input.tripId)
    .first<{ title: string; organizer_sub: string }>()
  if (!trip) return { sent: false, reason: 'no-trip' }
  const organiser = await db
    .prepare(`SELECT name, email FROM hikers WHERE sub = ?`)
    .bind(trip.organizer_sub)
    .first<{ name: string; email: string | null }>()
  const followUpNotes = input.followUpNotes.trim()
  if (!followUpNotes) return { sent: false, reason: 'no-email' }
  const organiserName = organiser?.name?.trim() || 'there'
  const message = closingFollowUpMessage({
    organiserName,
    tripTitle: String(trip.title),
    tripId: input.tripId,
    followUpNotes,
    origin: env.APP_ORIGIN,
  })
  // The in-app reminder is written first. The organiser still gets the reminder
  // when there is no email address, and an email failure cannot lose it.
  await createNotification(db, {
    recipientSub: trip.organizer_sub,
    recipientRole: 'organiser',
    type: 'closing_follow_up',
    title: message.subject,
    body: followUpNotes,
    link: `/schedule/${encodeURIComponent(input.tripId)}`,
  })
  const to = organiser?.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(env, to, message)
}

// ---------------------------------------------------------------------------
// Achievement notifications: a shared achievement is social, so the member
// should hear when it is approved, featured, congratulated or commented on,
// and when it earns them a milestone badge. Every notice rides the same
// best-effort email plumbing as the RSVP mail above.
// ---------------------------------------------------------------------------

/** The achievement page on the site, used by every notice. */
export function achievementUrl(origin: string | undefined, achievementId: string): string | null {
  if (!origin) return null
  return `${origin.replace(/\/$/, '')}/achievements/${encodeURIComponent(achievementId)}`
}

/** The badges a member earns as their published achievements add up. */
export const ACHIEVEMENT_MILESTONES = [
  { count: 1, badge: 'First Ascent' },
  { count: 5, badge: 'Trailblazer' },
  { count: 10, badge: 'Summit Seeker' },
  { count: 25, badge: 'Mountain Legend' },
  { count: 50, badge: 'Hall of Fame' },
  { count: 100, badge: 'Century Club' },
] as const

/** The badge a count earns, or null when the count is between milestones. */
export function achievementMilestone(count: number): { count: number; badge: string } | null {
  const found = ACHIEVEMENT_MILESTONES.find((milestone) => milestone.count === count)
  return found ? { count: found.count, badge: found.badge } : null
}

export interface AchievementNotice {
  /** Name of the member the notice is about. */
  hikerName: string
  achievementTitle: string
  achievementId: string
  origin?: string
}

/** To the member: an admin approved the submission and it is on the wall. */
export function achievementApprovedMessage(notice: AchievementNotice): { subject: string; text: string } {
  const link = achievementUrl(notice.origin, notice.achievementId)
  return {
    subject: `Your achievement is live: ${notice.achievementTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `Your achievement "${notice.achievementTitle}" has been approved and is now live on the ADVENTURE STORIES feed.`,
      '',
      'Other hikers can now see it, react to it and leave comments.',
      ...(link ? ['', `Open your achievement: ${link}`] : []),
    ].join('\n'),
  }
}

/** To the member: an admin put their achievement at the top of the wall. */
export function achievementFeaturedMessage(notice: AchievementNotice): { subject: string; text: string } {
  const link = achievementUrl(notice.origin, notice.achievementId)
  return {
    subject: `Your achievement is featured: ${notice.achievementTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `"${notice.achievementTitle}" has been featured on the ADVENTURE STORIES feed, where everyone in the community can see it first.`,
      ...(link ? ['', `Open your achievement: ${link}`] : []),
    ].join('\n'),
  }
}

/** To the author: another member sent congratulations. */
export function achievementCongratulationsMessage(
  notice: AchievementNotice & { actorName: string },
): { subject: string; text: string } {
  const link = achievementUrl(notice.origin, notice.achievementId)
  return {
    subject: `${notice.actorName} congratulated you: ${notice.achievementTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `${notice.actorName} sent congratulations on "${notice.achievementTitle}".`,
      '',
      'Open the wall to see the reactions and say thanks.',
      ...(link ? ['', `Open your achievement: ${link}`] : []),
    ].join('\n'),
  }
}

/** To the author: someone commented on their achievement. */
export function achievementCommentMessage(
  notice: AchievementNotice & { actorName: string; comment: string },
): { subject: string; text: string } {
  const link = achievementUrl(notice.origin, notice.achievementId)
  return {
    subject: `${notice.actorName} commented on ${notice.achievementTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `${notice.actorName} commented on "${notice.achievementTitle}":`,
      '',
      `"${notice.comment}"`,
      ...(link ? ['', `Reply on the wall: ${link}`] : []),
    ].join('\n'),
  }
}

/** To the commenter: someone replied to their comment. */
export function achievementReplyMessage(
  notice: AchievementNotice & { actorName: string; comment: string },
): { subject: string; text: string } {
  const link = achievementUrl(notice.origin, notice.achievementId)
  return {
    subject: `${notice.actorName} replied to your comment on ${notice.achievementTitle}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `${notice.actorName} replied to your comment on "${notice.achievementTitle}":`,
      '',
      `"${notice.comment}"`,
      ...(link ? ['', `Reply on the wall: ${link}`] : []),
    ].join('\n'),
  }
}

/** To the member: a count of published achievements earned a badge. */
export function achievementMilestoneMessage(notice: {
  hikerName: string
  count: number
  badge: string
  origin?: string
}): { subject: string; text: string } {
  const link = notice.origin ? `${notice.origin.replace(/\/$/, '')}/achievements` : null
  return {
    subject: `Badge unlocked: ${notice.badge}`,
    text: [
      `Hi ${notice.hikerName},`,
      '',
      `You have now shared ${notice.count} achievement${notice.count === 1 ? '' : 's'} on the ADVENTURE STORIES feed, which earns you the "${notice.badge}" badge.`,
      '',
      'Keep sharing your hikes and summits — the next badge is waiting.',
      ...(link ? ['', `Open the achievements wall: ${link}`] : []),
    ].join('\n'),
  }
}

interface AchievementNoticeRow {
  title: string
  author_sub: string
  name: string
  email: string | null
}

/** One achievement lookup plus its author, or null when it is gone. */
async function loadAchievementNotice(
  db: D1Database,
  achievementId: string,
): Promise<{ title: string; author: { sub: string; name: string; email: string | null } } | null> {
  const row = await db
    .prepare(
      `SELECT a.title, a.author_sub, h.name, h.email
       FROM achievements a JOIN hikers h ON h.sub = a.author_sub
       WHERE a.id = ?`,
    )
    .bind(achievementId)
    .first<AchievementNoticeRow>()
  if (!row) return null
  return { title: row.title, author: { sub: row.author_sub, name: row.name, email: row.email } }
}

/** To the author: an admin approved the submission. */
export async function notifyAchievementApproved(
  env: Env,
  db: D1Database,
  input: { achievementId: string },
): Promise<NotifyResult> {
  const loaded = await loadAchievementNotice(db, input.achievementId)
  if (!loaded) return { sent: false, reason: 'no-achievement' }
  const to = loaded.author.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(
    env,
    to,
    achievementApprovedMessage({
      hikerName: loaded.author.name,
      achievementTitle: loaded.title,
      achievementId: input.achievementId,
      origin: env.APP_ORIGIN,
    }),
  )
}

/** To the author: an admin featured the achievement. */
export async function notifyAchievementFeatured(
  env: Env,
  db: D1Database,
  input: { achievementId: string },
): Promise<NotifyResult> {
  const loaded = await loadAchievementNotice(db, input.achievementId)
  if (!loaded) return { sent: false, reason: 'no-achievement' }
  const to = loaded.author.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(
    env,
    to,
    achievementFeaturedMessage({
      hikerName: loaded.author.name,
      achievementTitle: loaded.title,
      achievementId: input.achievementId,
      origin: env.APP_ORIGIN,
    }),
  )
}

/** To the author: another member reacted with congratulations. */
export async function notifyAchievementCongratulated(
  env: Env,
  db: D1Database,
  input: { achievementId: string; actorSub: string },
): Promise<NotifyResult> {
  const loaded = await loadAchievementNotice(db, input.achievementId)
  if (!loaded) return { sent: false, reason: 'no-achievement' }
  // Congratulating your own achievement is not news worth an email.
  if (loaded.author.sub === input.actorSub) return { sent: false, reason: 'self' }
  const to = loaded.author.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  const actor = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(input.actorSub).first<{ name: string }>()
  return deliver(
    env,
    to,
    achievementCongratulationsMessage({
      hikerName: loaded.author.name,
      actorName: actor?.name?.trim() || 'A hiker',
      achievementTitle: loaded.title,
      achievementId: input.achievementId,
      origin: env.APP_ORIGIN,
    }),
  )
}

/**
 * To the author about a comment, or to the parent commenter about a reply.
 * A reply to one's own comment is left alone, and a reply whose parent cannot
 * be found falls back to notifying the achievement's author.
 */
export async function notifyAchievementComment(
  env: Env,
  db: D1Database,
  input: { achievementId: string; actorSub: string; comment: string; parentId?: string | null },
): Promise<NotifyResult> {
  const loaded = await loadAchievementNotice(db, input.achievementId)
  if (!loaded) return { sent: false, reason: 'no-achievement' }

  let recipient = loaded.author
  let reply = false
  if (input.parentId) {
    const parent = await db
      .prepare(
        `SELECT c.author_sub, h.name, h.email
         FROM achievement_comments c JOIN hikers h ON h.sub = c.author_sub
         WHERE c.id = ?`,
      )
      .bind(input.parentId)
      .first<{ author_sub: string; name: string; email: string | null }>()
    if (parent) {
      reply = true
      recipient = { sub: parent.author_sub, name: parent.name, email: parent.email }
    }
  }
  if (recipient.sub === input.actorSub) return { sent: false, reason: 'self' }
  const to = recipient.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }

  const actor = await db.prepare(`SELECT name FROM hikers WHERE sub = ?`).bind(input.actorSub).first<{ name: string }>()
  const notice = {
    hikerName: recipient.name,
    actorName: actor?.name?.trim() || 'A hiker',
    achievementTitle: loaded.title,
    achievementId: input.achievementId,
    comment: input.comment.slice(0, 400),
    origin: env.APP_ORIGIN,
  }
  return deliver(env, to, reply ? achievementReplyMessage(notice) : achievementCommentMessage(notice))
}

/**
 * To the author: their published count has just reached a badge threshold.
 * Only sent when the count is exactly a milestone, so editing an old record
 * cannot replay a badge the member already earned.
 */
export async function notifyAchievementMilestone(
  env: Env,
  db: D1Database,
  input: { achievementId: string },
): Promise<NotifyResult> {
  const loaded = await loadAchievementNotice(db, input.achievementId)
  if (!loaded) return { sent: false, reason: 'no-achievement' }
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM achievements WHERE author_sub = ? AND status = 'published'`)
    .bind(loaded.author.sub)
    .first<{ n: number }>()
  const milestone = achievementMilestone(Number(countRow?.n ?? 0))
  if (!milestone) return { sent: false, reason: 'not-milestone' }
  const to = loaded.author.email?.trim()
  if (!to) return { sent: false, reason: 'no-email' }
  return deliver(
    env,
    to,
    achievementMilestoneMessage({
      hikerName: loaded.author.name,
      count: milestone.count,
      badge: milestone.badge,
      origin: env.APP_ORIGIN,
    }),
  )
}
