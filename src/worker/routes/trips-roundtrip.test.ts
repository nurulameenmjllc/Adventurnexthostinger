import { Hono } from 'hono'
import { describe, expect, it } from 'vitest'

import type { AppContext, Env } from '../env'
import { trips } from './trips'

const TRIP_ID = 'new-trip'
const LEADER_SUB = 'leader-1'
const ADMIN_EMAIL = 'master@example.com'
const ADMIN = { sub: LEADER_SUB, email: ADMIN_EMAIL }

const env = (overrides: Partial<Env> = {}) =>
  ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', MASTER_ADMIN_EMAIL: ADMIN_EMAIL, ...overrides }) as unknown as Env

const tripRow = (meetAt: number, endsAt: number) => ({
  id: TRIP_ID,
  trail_id: null,
  organizer_sub: LEADER_SUB,
  title: 'Roundtrip hike',
  category: 'hike',
  meet_at: meetAt,
  ends_at: endsAt,
  whatsapp_url: null,
  meeting_point: null,
  pace: 'steady',
  capacity: null,
  details: null,
  status: 'open',
  timezone: 'Asia/Dubai',
  series_id: null,
  recurrence: 'none',
  created_at: 1,
  updated_at: 1,
  trail_name: null,
  trail_region: null,
  trail_difficulty: null,
  trail_distance: null,
  trail_elevation: null,
  trail_duration: null,
  trail_hue: null,
  trail_wikiloc: null,
  organizer_name: 'Layla Haddad',
  organizer_hue: 200,
  organizer_avatar: null,
  organizer_picture: null,
  going_count: 0,
  is_going: 0,
  is_organizer: 1,
})

function makeDb() {
  let insertedMeetAt = 0
  let insertedEndsAt = 0
  const db = {
    prepare(sql: string) {
      const st: any = { sql, _bind: [] as unknown[] }
      st.bind = (...args: unknown[]) => { st._bind = args; return st }
      st.first = async () => {
        if (sql.includes('SELECT id FROM trails WHERE id = ?')) return { id: 'trail-1' }
        if (sql.includes('FROM trips p')) {
          return tripRow(insertedMeetAt, insertedEndsAt)
        }
        if (sql.includes('FROM trips WHERE id = ?')) {
          return { id: TRIP_ID, organizer_sub: LEADER_SUB, title: 'Roundtrip hike', meet_at: insertedMeetAt, ends_at: insertedEndsAt, timezone: 'Asia/Dubai' }
        }
        return null
      }
      st.all = async () => ({ results: [] })
      st.run = async () => {
        if (sql.includes('UPDATE trips SET')) {
          const binds = st._bind as unknown[]
          // UPDATE binds: trail_id, title, category, meet_at, ends_at, ...
          insertedMeetAt = Number(binds[3])
          insertedEndsAt = Number(binds[4])
        }
        return { meta: { changes: 1 } }
      }
      return st
    },
    batch: async (stmts: any[]) => {
      for (const s of stmts) {
        if (s.sql.includes('INSERT INTO trips')) {
          const binds = s._bind as unknown[]
          // INSERT binds: id, trail_id, organizer_sub, host_sub, lead_sub, title, category, meet_at, ends_at, ...
          insertedMeetAt = Number(binds[7])
          insertedEndsAt = Number(binds[8])
        }
      }
      return stmts.map(() => ({ results: [] }))
    },
  } as unknown as D1Database
  return db
}

function appFor(db: D1Database) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', ADMIN as never)
    await next()
  })
  app.route('/api/trips', trips)
  return app
}

function background() {
  const pending: Promise<unknown>[] = []
  return {
    pending,
    executionCtx: {
      waitUntil: (promise: Promise<unknown>) => pending.push(promise),
      passThroughOnException: () => {},
    } as unknown as ExecutionContext,
  }
}

describe('roundtrip meetAt/endsAt preservation through POST', () => {
  it('stores differing start and end dates and times', async () => {
    const db = makeDb()
    const meetAt = Date.UTC(2026, 11, 5, 4, 0) // 08:00 Dubai
    const endsAt = Date.UTC(2026, 11, 6, 10, 30) // next day 14:30 Dubai

    const response = await appFor(db).request('/api/trips', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Roundtrip hike',
        meetAt,
        endsAt,
        timezone: 'Asia/Dubai',
        category: 'hike',
        pace: 'steady',
      }),
    }, env(), background().executionCtx)

    expect(response.status).toBe(201)
    const body = await response.json() as { trip: { meetAt: number; endsAt: number } }
    const trip = body.trip
    expect(trip.meetAt).toBe(meetAt)
    expect(trip.endsAt).toBe(endsAt)
  })

  it('preserves same-day differing times', async () => {
    const db = makeDb()
    const meetAt = Date.UTC(2026, 11, 5, 4, 0)
    const endsAt = Date.UTC(2026, 11, 5, 5, 30)

    const response = await appFor(db).request('/api/trips', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Same-day hike',
        meetAt,
        endsAt,
        timezone: 'Asia/Dubai',
        category: 'hike',
        pace: 'steady',
      }),
    }, env(), background().executionCtx)

    expect(response.status).toBe(201)
    const body = await response.json() as { trip: { meetAt: number; endsAt: number } }
    const trip = body.trip
    expect(trip.meetAt).toBe(meetAt)
    expect(trip.endsAt).toBe(endsAt)
  })

  it('preserves midnight-crossing differing times', async () => {
    const db = makeDb()
    const meetAt = Date.UTC(2026, 11, 5, 19, 0)
    const endsAt = Date.UTC(2026, 11, 5, 21, 0)

    const response = await appFor(db).request('/api/trips', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Midnight-crossing hike',
        meetAt,
        endsAt,
        timezone: 'Asia/Dubai',
        category: 'hike',
        pace: 'steady',
      }),
    }, env(), background().executionCtx)

    expect(response.status).toBe(201)
    const body = await response.json() as { trip: { meetAt: number; endsAt: number } }
    const trip = body.trip
    expect(trip.meetAt).toBe(meetAt)
    expect(trip.endsAt).toBe(endsAt)
  })
})

describe('roundtrip meetAt/endsAt preservation through PATCH', () => {
  it('preserves differing start and end dates and times on edit', async () => {
    const db = makeDb()
    const meetAt = Date.UTC(2026, 11, 5, 4, 0)
    const endsAt = Date.UTC(2026, 11, 6, 10, 30)

    const response = await appFor(db).request('/api/trips/' + TRIP_ID, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Updated Roundtrip hike',
        meetAt,
        endsAt,
        timezone: 'Asia/Dubai',
        category: 'hike',
        pace: 'steady',
      }),
    }, env(), background().executionCtx)

    expect(response.status).toBe(200)
    const body = await response.json() as { trip: { meetAt: number; endsAt: number } }
    const trip = body.trip
    expect(trip.meetAt).toBe(meetAt)
    expect(trip.endsAt).toBe(endsAt)
  })

  it('preserves start time when only end date changes', async () => {
    const db = makeDb()
    const meetAt = Date.UTC(2026, 11, 5, 4, 0)
    const newEndsAt = Date.UTC(2026, 11, 7, 10, 30)

    const response = await appFor(db).request('/api/trips/' + TRIP_ID, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Updated Roundtrip hike',
        meetAt,
        endsAt: newEndsAt,
        timezone: 'Asia/Dubai',
        category: 'hike',
        pace: 'steady',
      }),
    }, env(), background().executionCtx)

    expect(response.status).toBe(200)
    const body = await response.json() as { trip: { meetAt: number; endsAt: number } }
    const trip = body.trip
    expect(trip.meetAt).toBe(meetAt)
    expect(trip.endsAt).toBe(newEndsAt)
  })

  it('preserves end time when only start date changes', async () => {
    const db = makeDb()
    const newMeetAt = Date.UTC(2026, 11, 6, 4, 0)
    const endsAt = Date.UTC(2026, 11, 6, 10, 30)

    const response = await appFor(db).request('/api/trips/' + TRIP_ID, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        title: 'Updated Roundtrip hike',
        meetAt: newMeetAt,
        endsAt,
        timezone: 'Asia/Dubai',
        category: 'hike',
        pace: 'steady',
      }),
    }, env(), background().executionCtx)

    expect(response.status).toBe(200)
    const body = await response.json() as { trip: { meetAt: number; endsAt: number } }
    const trip = body.trip
    expect(trip.meetAt).toBe(newMeetAt)
    expect(trip.endsAt).toBe(endsAt)
  })
})