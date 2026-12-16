import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from './db'
import { HEAT_ALERT_DAYS, heatOrganizerMessage, heatWarningMessage, sweepHeatAlerts } from './heat'
import { DAY_MS, sqliteD1 } from './test-d1'
import { FORECAST_HORIZON_DAYS, localParts } from '../shared/weather'

const ENV = { APP_ORIGIN: 'http://localhost', RESEND_API_KEY: 'test-key' } as never

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, created_at, updated_at) VALUES
      ('organizer', 'Layla', 200, 'layla@example.com', ${now}, ${now}),
      ('hiker', 'Ravi', 10, 'ravi@example.com', ${now}, ${now}),
      ('waiting', 'Sam', 20, 'sam@example.com', ${now}, ${now}),
      ('rejected', 'Noor', 30, 'noor@example.com', ${now}, ${now});
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
      VALUES ('trail-heat', 'organizer', 'Heat Trail', 'RAK', 8, 320, 180, 'moderate', ${now}, ${now});
  `)
})

afterEach(() => vi.unstubAllGlobals())

function insertTrip(id: string, meetAt: number, meetingPoint: string) {
  db.exec(`
    INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, meeting_point, created_at, updated_at)
    VALUES ('${id}', 'trail-heat', 'organizer', 'Hike ${id}', 'hike', ${meetAt}, ${meetAt + 4 * 3_600_000}, 4, 'steady', 'open', 'Asia/Dubai', '${meetingPoint}', ${Date.now()}, ${Date.now()});
    INSERT INTO rsvps (id, trip_id, hiker_sub, status, created_at) VALUES
      ('${id}:hiker', '${id}', 'hiker', 'accepted', 1),
      ('${id}:waiting', '${id}', 'waiting', 'waiting', 2),
      ('${id}:rejected', '${id}', 'rejected', 'rejected', 3);
  `)
}

type SentEmail = { to: string | string[]; subject: string }
type SentEmails = SentEmail[] & {
  whatsapp: { to: string[]; template: string; message: string }[]
}

function stubForecast(maxC: number, meetAt: number) {
  const date = localParts(meetAt, 'Asia/Dubai').date
  const sent = [] as unknown as SentEmails
  sent.whatsapp = []
  const mock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    if (url.includes('api.open-meteo.com')) {
      return new Response(
        JSON.stringify({
          daily: { time: [date], temperature_2m_max: [maxC], temperature_2m_min: [30], weather_code: [0] },
          hourly: { time: [`${date}T06:00`], temperature_2m: [35] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (url.includes('api.resend.com')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { to: string | string[]; subject: string }
      sent.push({ to: body.to, subject: body.subject })
      return new Response('{"id":"email-1"}', { status: 200 })
    }
    if (url.includes('api.sent.dm')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        to: string[]
        template: { id: string; parameters: { message: string } }
      }
      sent.whatsapp.push({ to: body.to, template: body.template.id, message: body.template.parameters.message })
      return new Response('{"id":"wa-1"}', { status: 200 })
    }
    return new Response('{}', { status: 200 })
  })
  vi.stubGlobal('fetch', mock)
  return sent
}

const notifications = () =>
  db.prepare(`SELECT recipient_sub, type, title FROM notifications ORDER BY recipient_sub, type`).all() as {
    recipient_sub: string
    type: string
    title: string
  }[]

describe('heat forecast alerts', () => {
  it('warns every live RSVP and suggests an earlier start, once', async () => {
    const meetAt = Date.now() + 2 * DAY_MS
    insertTrip('hot', meetAt, 'Wadi Shawka, RAK')
    const sent = stubForecast(42, meetAt)

    await sweepHeatAlerts(ENV, sqliteD1(db), Date.now())

    const rows = notifications()
    expect(rows.filter((row) => row.type === 'heat_warning').map((row) => row.recipient_sub)).toEqual(['hiker', 'waiting'])
    expect(rows.find((row) => row.type === 'heat_organizer')).toMatchObject({
      recipient_sub: 'organizer',
      title: 'Earlier start suggested: Hike hot (42°C)',
    })
    expect(rows.some((row) => row.recipient_sub === 'rejected')).toBe(false)
    expect(sent.flatMap((email) => email.to).sort()).toEqual(['layla@example.com', 'ravi@example.com', 'sam@example.com'])

    await sweepHeatAlerts(ENV, sqliteD1(db), Date.now() + 1000)
    expect(notifications()).toHaveLength(3)
    expect(sent).toHaveLength(3)
  })

  it('does not push a warning for a hike more than a week away', async () => {
    const meetAt = Date.now() + 10 * DAY_MS
    insertTrip('far', meetAt, 'Wadi Shawka, RAK')
    const sent = stubForecast(42, meetAt)

    await sweepHeatAlerts(ENV, sqliteD1(db), Date.now())

    expect(notifications()).toHaveLength(0)
    expect(sent).toHaveLength(0)
    // The wider forecast still belongs on the hike page; only the push waits.
    expect(FORECAST_HORIZON_DAYS).toBeGreaterThan(HEAT_ALERT_DAYS)
  })

  it('stays quiet below the 40°C threshold', async () => {
    const meetAt = Date.now() + 3 * DAY_MS
    insertTrip('cool', meetAt, 'Jebel Jais, RAK')
    const sent = stubForecast(39, meetAt)

    await sweepHeatAlerts(ENV, sqliteD1(db), Date.now())

    expect(notifications()).toHaveLength(0)
    expect(sent).toHaveLength(0)
  })

  it('sends heat warnings to opted-in members and the organiser on WhatsApp', async () => {
    const meetAt = Date.now() + 2 * DAY_MS
    insertTrip('wa-heat', meetAt, 'Wadi Shawka, RAK')
    db.exec(`UPDATE hikers SET phone = '+971500000000', whatsapp_opt_in = 1 WHERE sub IN ('organizer', 'hiker', 'waiting')`)
    const sent = stubForecast(42, meetAt)

    await sweepHeatAlerts(
      {
        APP_ORIGIN: 'http://localhost',
        RESEND_API_KEY: 'test-key',
        SENT_API_KEY: 'sent-key',
        SENT_REMINDER_TEMPLATE_ID: 'reminder-template',
      } as never,
      sqliteD1(db),
      Date.now(),
    )

    expect(sent.whatsapp.map((message) => message.to[0]).sort()).toEqual([
      '+971500000000',
      '+971500000000',
      '+971500000000',
    ])
    expect(sent.whatsapp.every((message) => message.template === 'reminder-template')).toBe(true)
    expect(sent.whatsapp.some((message) => message.message.includes('Extreme heat'))).toBe(true)
    expect(sent.whatsapp.some((message) => message.message.includes('Earlier start suggested'))).toBe(true)
  })

  it('puts the temperature, advice and earlier-start suggestion in the words', () => {
    const meetAt = Date.now() + 2 * DAY_MS
    const heat = {
      trip: {
        id: 'hot',
        title: 'Hike hot',
        organizer_sub: 'organizer',
        meet_at: meetAt,
        timezone: 'Asia/Dubai',
        meeting_point: 'Wadi Shawka, RAK',
        region: 'RAK',
      },
      place: { name: 'Wadi Shawka', lat: 25.097, lon: 55.978 },
      forecast: {
        date: '2026-12-08',
        dayLabel: 'Tue 8 Dec',
        clock: '06:00',
        maxC: 42,
        minC: 30,
        atStartC: 35,
        code: 0,
      },
    }
    const hiker = heatWarningMessage(heat, 'Ravi', 'https://example.com')
    expect(hiker.subject).toContain('42°C')
    expect(hiker.text).toContain('3–4 litres')
    expect(hiker.text).toContain('https://example.com/schedule/hot')

    const organizer = heatOrganizerMessage(heat, 'Layla', 'https://example.com')
    expect(organizer.subject).toContain('Earlier start suggested')
    expect(organizer.text).toContain('Consider moving the start earlier')
  })
})
