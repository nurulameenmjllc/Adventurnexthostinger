import { Hono } from 'hono'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { AppContext, Env } from '../env'
import { trips } from './trips'

/**
 * Cancelling a hike deletes the trip and its RSVPs, so the roster has to be
 * read before the delete. This checks that everyone holding a place is emailed.
 */

const TRIP_ID = 'trip-1'
const LEADER_SUB = 'leader-1'
const LEADER = { sub: LEADER_SUB, email: 'layla@example.com' }
// A week from today, so the fixture hike is always still ahead of any date the
// suite runs on. A fixed date silently changes meaning once it passes.
const MEET_AT = (() => {
  const d = new Date(Date.now() + 7 * 86_400_000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 5)
})()

/** A dd/mm/yyyy hh:mm stamp in Dubai time, for a moment in UTC. */
const dubaiStamp = (ms: number) => {
  const m = new Date(ms + 4 * 3_600_000)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(m.getUTCDate())}/${pad(m.getUTCMonth() + 1)}/${m.getUTCFullYear()} ${pad(m.getUTCHours())}:${pad(m.getUTCMinutes())}`
}

const env = () => ({ RESEND_API_KEY: 'test-key', APP_ORIGIN: 'https://hikes.example', MASTER_ADMIN_EMAIL: 'layla@example.com' }) as unknown as Env

const tripRow = {
  id: TRIP_ID,
  organizer_sub: LEADER_SUB,
  title: 'Wadi Shawka loop',
  category: 'hike',
  meet_at: MEET_AT,
  timezone: 'Asia/Dubai',
  meeting_point: 'Wadi Shawka car park',
  status: 'open',
  trail_id: 'trail-1',
  pace: 'steady',
  capacity: 10,
  going_count: 2,
  is_organizer: 1,
  is_going: 1,
}

function cancelDb(recipients: { name: string; email: string | null }[], meetAt = MEET_AT) {
  return {
    prepare(sql: string) {
      const statement = {
        sql,
        bind: () => statement,
        first: async () => {
          if (sql.includes('SELECT organizer_sub, title')) {
            return { ...tripRow, meet_at: meetAt }
          }
          if (sql.includes('FROM trips p')) return tripRow
          return null
        },
        all: async () => (sql.includes('FROM rsvps r JOIN hikers') ? { results: recipients } : { results: [] }),
        run: async () => ({ meta: { changes: 1 } }),
      }
      return statement
    },
    batch: async (statements: { sql: string }[]) => statements.map(() => ({ results: [] })),
  } as unknown as D1Database
}

function appFor(db: D1Database) {
  const app = new Hono<AppContext>()
  app.use('*', async (c, next) => {
    c.set('db', db)
    c.set('user', LEADER as never)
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

function stubEmail() {
  const mock = vi.fn(async () => new Response('{"id":"email-1"}', { status: 200 }))
  vi.stubGlobal('fetch', mock)
  return mock
}

const sentBodies = (mock: ReturnType<typeof stubEmail>) =>
  mock.mock.calls.map((call) => {
    const [, init] = call as unknown as [string, RequestInit]
    return JSON.parse(String(init.body)) as { to: string[]; subject: string; text: string }
  })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('cancelling a hike', () => {
  it('emails everyone who held a place, with the details of the hike that is off', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(
      cancelDb([
        { name: 'Ravi Kumar', email: 'ravi@example.com' },
        { name: 'Sam Ito', email: 'sam@example.com' },
        { name: 'No Mail', email: null },
      ]),
    ).request(`/api/trips/${TRIP_ID}`, { method: 'DELETE' }, env(), executionCtx)

    expect(response.status).toBe(200)
    await Promise.all(pending)

    const sent = sentBodies(fetchMock)
    expect(sent.map((mail) => mail.to[0])).toEqual(['ravi@example.com', 'sam@example.com'])
    expect(sent[0].subject).toBe('Hike cancelled: Wadi Shawka loop')
    // 05:00 UTC is 09:00 in Dubai. The stamp follows the fixture date.
    expect(sent[0].text).toContain(`${dubaiStamp(MEET_AT)}, at Wadi Shawka car park has been cancelled`)
  })

  it('stays quiet for a hike that already happened', async () => {
    const fetchMock = stubEmail()
    const { pending, executionCtx } = background()

    const response = await appFor(cancelDb([{ name: 'Ravi Kumar', email: 'ravi@example.com' }], Date.now() - 60_000)).request(
      `/api/trips/${TRIP_ID}`,
      { method: 'DELETE' },
      env(),
      executionCtx,
    )

    expect(response.status).toBe(200)
    await Promise.all(pending)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
