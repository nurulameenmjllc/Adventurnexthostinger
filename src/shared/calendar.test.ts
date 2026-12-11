import { describe, expect, it } from 'vitest'

import { calendarFilename, icsText, icsTimestamp, tripCalendar, type CalendarTrip } from './calendar'

const MEET_AT = Date.UTC(2026, 11, 15, 5, 30)

const trip: CalendarTrip = {
  id: 'trip-1',
  title: 'Wadi Shawka loop',
  meetAt: MEET_AT,
  endsAt: null,
  meetingPoint: 'Wadi Shawka car park',
  trail: { name: 'Wadi Shawka', region: 'RAK', durationMin: 180 },
}

/** Unfolding is what a calendar does before reading a property. */
const unfold = (ics: string) => ics.replace(/\r\n[ \t]/g, '')

describe('tripCalendar', () => {
  it('writes a UTC event with the trail duration when the hike has no end time', () => {
    const ics = unfold(tripCalendar(trip, { origin: 'https://adventurnext.com', now: MEET_AT }))
    expect(ics).toContain('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n')
    expect(ics).toContain('BEGIN:VEVENT\r\n')
    expect(ics).toContain(`UID:trip-1@adventurnext\r\n`)
    expect(ics).toContain('DTSTART:20261215T053000Z\r\n')
    expect(ics).toContain('DTEND:20261215T083000Z\r\n')
    expect(ics).toContain('SUMMARY:Wadi Shawka loop\r\n')
    expect(ics).toContain(`LOCATION:${icsText('Wadi Shawka car park — Wadi Shawka, RAK')}\r\n`)
    expect(ics).toContain('URL:https://adventurnext.com/schedule/trip-1\r\n')
    expect(ics.endsWith('END:VCALENDAR\r\n')).toBe(true)
  })

  it('keeps a stated end time and escapes what the format reserves', () => {
    const ics = unfold(
      tripCalendar({
        ...trip,
        title: 'Sunrise, then tea; back by noon',
        meetingPoint: 'Café\nby the dam',
        endsAt: MEET_AT + 5 * 3_600_000,
      }),
    )
    expect(ics).toContain('DTEND:20261215T103000Z\r\n')
    expect(ics).toContain('SUMMARY:Sunrise\\, then tea\\; back by noon\r\n')
    expect(ics).toContain(`LOCATION:${icsText('Café\nby the dam — Wadi Shawka, RAK')}\r\n`)
  })

  it('folds long values without losing a character', () => {
    const meetingPoint = `Hatta Region, ${'very '.repeat(40)}far end`
    const ics = tripCalendar({ ...trip, meetingPoint })
    for (const line of ics.split('\r\n')) expect(line.length).toBeLessThanOrEqual(75)
    expect(unfold(ics)).toContain(`LOCATION:${icsText(`${meetingPoint} — Wadi Shawka, RAK`)}`)
  })

  it('omits the details link when the worker has no origin to name', () => {
    const ics = tripCalendar(trip)
    expect(ics).not.toContain('URL:')
    expect(ics).toContain('DESCRIPTION:Hike with Adventur Next: Wadi Shawka.')
  })

  it('names the download after the hike', () => {
    expect(calendarFilename('Wadi Shawka loop')).toBe('wadi-shawka-loop.ics')
    expect(calendarFilename('  Sunrise  /  ridge  ')).toBe('sunrise-ridge.ics')
    expect(calendarFilename('***')).toBe('hike.ics')
  })

  it('formats epochs as the UTC stamps calendars read', () => {
    expect(icsTimestamp(MEET_AT)).toBe('20261215T053000Z')
    expect(icsTimestamp(Date.UTC(2026, 0, 1))).toBe('20260101T000000Z')
  })
})
