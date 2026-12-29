import { formatDmyDate } from './date'
import { DIFFICULTY_LABEL, PACES, type Difficulty, type Pace, type RsvpStatus } from './types'

/** Only an accepted or checked-in RSVP is a confirmed place on the hike. */
export function isConfirmedParticipation(status: RsvpStatus | null | undefined): boolean {
  return status === 'accepted' || status === 'checked_in'
}

/** Longest invitation link the app stores. */
const MAX_LINK_LENGTH = 300

/**
 * Normalise a pasted WhatsApp invitation link. A bare link gets https; only
 * whatsapp.com / wa.me hosts with a real path are accepted, so nothing else can
 * be stored or shown. Returns null for anything that is not an invite.
 */
export function normalizeWhatsAppInvite(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const raw = value.trim().slice(0, MAX_LINK_LENGTH)
  if (!raw) return null
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `https://${raw}`
  try {
    const url = new URL(withScheme)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
    const host = url.hostname.toLowerCase()
    const whatsappHost = host === 'whatsapp.com' || host.endsWith('.whatsapp.com')
    const waHost = host === 'wa.me' || host.endsWith('.wa.me')
    if (!whatsappHost && !waHost) return null
    // A bare homepage is not an invitation. Real links carry a code/number path or a query.
    if (url.pathname.replace(/\/+$/, '') === '' && !url.search) return null
    url.protocol = 'https:'
    return url.toString()
  } catch {
    return null
  }
}

export function isWhatsAppInviteUrl(value: unknown): boolean {
  return normalizeWhatsAppInvite(value) !== null
}

export interface WhatsAppGroupInfo {
  title: string
  meetAt: number
  timezone?: string | null
  meetingPoint?: string | null
  details?: string | null
  pace?: Pace | null
  trail?: {
    name?: string | null
    difficulty?: Difficulty | null
    distanceKm?: number | null
    elevationM?: number | null
    durationMin?: number | null
  } | null
}

/** A suggested WhatsApp group name from the hike name and its date. */
export function suggestedWhatsAppGroupName(input: Pick<WhatsAppGroupInfo, 'title' | 'meetAt' | 'timezone'>): string {
  const title = input.title.trim() || 'Hike'
  return `${title} — ${formatDmyDate(input.meetAt, input.timezone)}`
}

/** 24-hour meeting time in the hike's time zone. */
export function formatWhatsAppTime(ts: number, zone?: string | null): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      ...(zone ? { timeZone: zone } : {}),
    }).formatToParts(new Date(ts))
    const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? ''
    const hh = get('hour')
    const mm = get('minute')
    if (hh && mm) return `${hh}:${mm}`
  } catch {
    /* fall through */
  }
  const d = new Date(ts)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

function trailDuration(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = Math.round(minutes % 60)
  if (!h) return `${m}m`
  return m ? `${h}h ${m}m` : `${h}h`
}

/**
 * The welcome message the organiser pastes into the new WhatsApp group. It
 * carries the hike name, date, meeting time, meeting point and the plan.
 */
export function buildWhatsAppWelcomeMessage(input: WhatsAppGroupInfo): string {
  const title = input.title.trim() || 'Hike'
  const lines = [
    `Hi hikers! Welcome to the WhatsApp group for ${title}.`,
    '',
    `Hike: ${title}`,
    `Date: ${formatDmyDate(input.meetAt, input.timezone)}`,
    `Meeting time: ${formatWhatsAppTime(input.meetAt, input.timezone)}`,
    `Meeting point: ${input.meetingPoint?.trim() || 'To be confirmed'}`,
  ]
  const trail = input.trail
  if (trail?.name) lines.push(`Trail: ${trail.name}`)
  if (trail?.difficulty) lines.push(`Difficulty: ${DIFFICULTY_LABEL[trail.difficulty]}`)
  if (trail?.distanceKm) lines.push(`Distance: ${Number(trail.distanceKm.toFixed(2))} km`)
  if (trail?.elevationM) lines.push(`Ascent: ${Math.round(trail.elevationM)} m`)
  if (trail?.durationMin) lines.push(`Time on trail: ${trailDuration(trail.durationMin)}`)
  if (input.pace) {
    const pace = PACES.find((entry) => entry.key === input.pace)
    if (pace) lines.push(`Pace: ${pace.label}`)
  }
  if (input.details?.trim()) lines.push('', `Plan: ${input.details.trim()}`)
  lines.push('', 'See you on the trail!')
  return lines.join('\n')
}
