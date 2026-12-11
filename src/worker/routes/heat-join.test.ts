import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { ensureSchema } from '../db'
import { sqliteD1 } from '../test-d1'
import { localParts } from '../../shared/weather'
import { background, run, tripsApp } from './trips-test-helpers'

const ENV = { APP_ORIGIN: 'http://localhost' } as never
const DAY = 86_400_000

let db: DatabaseSync

beforeEach(async () => {
  db = new DatabaseSync(':memory:')
  await ensureSchema(sqliteD1(db))
  const now = Date.now()
  db.exec(`
    INSERT INTO hikers (sub, name, hue, email, registration_complete, created_at, updated_at) VALUES
      ('organizer', 'Layla', 200, 'layla@example.com', 1, ${now}, ${now}),
      ('hiker', 'Ravi', 10, 'ravi@example.com', 1, ${now}, ${now});
    INSERT INTO trails (id, created_by, name, region, distance_km, elevation_m, duration_min, difficulty, created_at, updated_at)
      VALUES ('trail-heat', 'organizer', 'Heat Trail', 'RAK', 8, 320, 180, 'moderate', ${now}, ${now});
  `)
})

afterEach(() => vi.unstubAllGlobals())

function insertTrip(id: string, meetAt: number, meetingPoint: string) {
  run(
    db,
    `INSERT INTO trips (id, trail_id, organizer_sub, title, category, meet_at, ends_at, capacity, pace, status, timezone, meeting_point, created_at, updated_at)
     VALUES (?, 'trail-heat', 'organizer', ?, 'hike', ?, ?, 4, 'steady', 'open', 'Asia/Dubai', ?, ?, ?)`,
    id,
    `Hike ${id}`,
    meetAt,
    meetAt + 4 * 3_600_000,
    meetingPoint,
    Date.now(),
    Date.now(),
  )
}

function stubForecast(maxC: number, meetAt: number) {
  const date = localParts(meetAt, 'Asia/Dubai').date
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          daily: { time: [date], temperature_2m_max: [maxC], temperature_2m_min: [30], weather_code: [0] },
          hourly: { time: [`${date}T06:00`], temperature_2m: [35] },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    ),
  )
}

const statusOf = (tripId: string) =>
  (
    db.prepare(`SELECT status FROM rsvps WHERE trip_id = ? AND hiker_sub = 'hiker'`) as unknown as {
      get(...values: unknown[]): { status: string } | undefined
    }
  ).get(tripId)?.status ?? null

const join = (tripId: string, body: unknown = {}) => {
  const bg = background()
  return tripsApp(db, { sub: 'hiker', email: 'ravi@example.com' }).request(
    `/api/trips/${tripId}/join`,
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
    ENV,
    bg.executionCtx,
  )
}

describe('joining a hike in extreme heat', () => {
  it('refuses the sign-up until the member acknowledges the forecast', async () => {
    const meetAt = Date.now() + 2 * DAY
    insertTrip('hot', meetAt, 'Wadi Shawka, RAK')
    stubForecast(42, meetAt)

    const refused = await join('hot')
    expect(refused.status).toBe(409)
    const body = (await refused.json()) as { error: string; message: string; forecast: { maxC: number } }
    expect(body.error).toBe('extreme_heat')
    expect(body.forecast.maxC).toBe(42)
    expect(body.message).toContain('3–4 litres')
    expect(statusOf('hot')).toBeNull()

    const accepted = await join('hot', { heatAcknowledged: true })
    expect(accepted.status).toBe(200)
    expect(statusOf('hot')).toBe('accepted')
  })

  it('takes a normal sign-up without a warning below the threshold', async () => {
    const meetAt = Date.now() + 3 * DAY
    insertTrip('cool', meetAt, 'Jebel Jais, RAK')
    stubForecast(39, meetAt)

    const accepted = await join('cool')
    expect(accepted.status).toBe(200)
    expect(statusOf('cool')).toBe('accepted')
  })
})
