/**
 * A hike as a calendar file (.ics).
 *
 * The file is the only part of a hike that has to work with no account, no
 * network and no app: whatever calendar the reader uses can open it and keep the
 * meet time. It therefore carries nothing a visitor cannot already see — the
 * title, the meet and end times, the meeting point and the trail — and never the
 * WhatsApp invite or the organiser's notes.
 */

export type CalendarTrip = {
  id: string
  title: string
  meetAt: number
  endsAt: number | null
  meetingPoint: string | null
  trail: { name: string; region: string | null; durationMin: number } | null
}

/** A hike with no end time gets two hours, or the trail's own duration. */
const DEFAULT_MINUTES = 120

/** `20261215T050000Z`: the UTC form every calendar reads without a timezone. */
export function icsTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
}

/** RFC 5545 text: these four characters end a value or change its meaning. */
export function icsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r?\n/g, '\\n')
}

/** A filename a browser and a phone's file picker both accept. */
export function calendarFilename(title: string): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
  return `${slug || 'hike'}.ics`
}

/**
 * Long values are folded at 74 characters with a leading space, as the format
 * requires. Characters are counted rather than octets: a folded line stays valid
 * either way, and an accent or an emoji cannot be split in half.
 */
function fold(line: string): string {
  if (line.length <= 74) return line
  const parts = [line.slice(0, 74)]
  let rest = line.slice(74)
  while (rest.length > 73) {
    parts.push(` ${rest.slice(0, 73)}`)
    rest = rest.slice(73)
  }
  parts.push(` ${rest}`)
  return parts.join('\r\n')
}

export function tripCalendar(trip: CalendarTrip, options: { origin?: string | null; now?: number } = {}): string {
  const start = trip.meetAt
  const minutes = trip.trail && trip.trail.durationMin > 0 ? trip.trail.durationMin : DEFAULT_MINUTES
  const end = trip.endsAt && trip.endsAt > start ? trip.endsAt : start + minutes * 60_000
  const trailPlace = trip.trail ? [trip.trail.name, trip.trail.region].filter(Boolean).join(', ') : ''
  const place = [trip.meetingPoint, trailPlace]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(' — ')
  const link = options.origin ? `${options.origin.replace(/\/$/, '')}/schedule/${trip.id}` : null
  const summary = trip.trail?.name ? `Hike with Adventur Next: ${trip.trail.name}.` : `Hike with Adventur Next: ${trip.title}.`
  const description = `${summary}${link ? ` Details: ${link}` : ''}`

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Adventur Next//Hike calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${trip.id}@adventurnext`,
    `DTSTAMP:${icsTimestamp(options.now ?? Date.now())}`,
    `DTSTART:${icsTimestamp(start)}`,
    `DTEND:${icsTimestamp(end)}`,
    `SUMMARY:${icsText(trip.title)}`,
    ...(place ? [`LOCATION:${icsText(place)}`] : []),
    `DESCRIPTION:${icsText(description)}`,
    ...(link ? [`URL:${link}`] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]

  // CRLF is required by the format; the trailing one ends the last line.
  return `${lines.map(fold).join('\r\n')}\r\n`
}
